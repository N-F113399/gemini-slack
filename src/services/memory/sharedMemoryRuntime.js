import logger from "../../utils/logger.js";
import { extractSharedMemories } from "./sharedMemoryExtractor.js";
import { createMemoryExtractionQueue } from "./memoryExtractionQueue.js";
import { retrieveSharedMemoryContext } from "./sharedMemoryRetrieval.js";
import { isSharedMemoryEligible } from "./sharedMemoryGovernance.js";

const queue = createMemoryExtractionQueue({
  concurrency: 1,
  maxQueueSize: 100,
  maxJobsPerWorkspace: 10,
  logger,
  processor: async job => {
    if (!await isSharedMemoryEligible({
      workspaceId: job.workspaceId,
      platform: job.source?.platform,
      actorRef: job.source?.actorRef,
    })) return { accepted: false, reason: "governance_not_eligible" };

    return extractSharedMemories({
      provider: job.provider,
      workspaceId: job.workspaceId,
      userText: job.userText,
      source: job.source,
      minConfidence: job.minConfidence,
      minImportance: job.minImportance,
      isEligible: () => isSharedMemoryEligible({
        workspaceId: job.workspaceId,
        platform: job.source?.platform,
        actorRef: job.source?.actorRef,
      }),
    });
  },
});

export async function enqueueSharedMemoryExtraction({ request, provider, userText }) {
  if (process.env.SHARED_MEMORY_EXTRACTION_ENABLED !== "true") {
    return { accepted: false, reason: "disabled" };
  }
  if (request?.memoryEligibility?.checked !== true || request?.memoryEligibility?.allowed !== true) {
    return { accepted: false, reason: "eligibility_unverified" };
  }

  const workspaceId = request?.workspace?.id;
  const messageId = request?.message?.id;
  const platform = request?.metadata?.platform;
  const actorId = request?.actor?.id;
  if (!workspaceId || !messageId || !platform || !actorId || !userText?.trim()) {
    return { accepted: false, reason: "missing_trusted_context" };
  }

  const actorRef = `${platform}:${actorId}`;
  if (!await isSharedMemoryEligible({ workspaceId, platform, actorRef })) {
    return { accepted: false, reason: "governance_not_eligible" };
  }

  return queue.enqueue({
    workspaceId,
    messageId,
    platform,
    userText,
    provider,
    minConfidence: Number.isFinite(Number(process.env.SHARED_MEMORY_EXTRACTION_MIN_CONFIDENCE))
      && Number(process.env.SHARED_MEMORY_EXTRACTION_MIN_CONFIDENCE) >= 0.85
      && Number(process.env.SHARED_MEMORY_EXTRACTION_MIN_CONFIDENCE) <= 1
      ? Number(process.env.SHARED_MEMORY_EXTRACTION_MIN_CONFIDENCE)
      : 0.85,
    minImportance: Number.isInteger(Number(process.env.SHARED_MEMORY_EXTRACTION_MIN_IMPORTANCE))
      && Number(process.env.SHARED_MEMORY_EXTRACTION_MIN_IMPORTANCE) >= 3
      && Number(process.env.SHARED_MEMORY_EXTRACTION_MIN_IMPORTANCE) <= 5
      ? Number(process.env.SHARED_MEMORY_EXTRACTION_MIN_IMPORTANCE)
      : 3,
    source: {
      platform,
      conversationId: request?.conversation?.id || null,
      messageId,
      actorRef,
    },
  });
}

export async function getSharedMemoryContext({ request, queryText }) {
  if (process.env.SHARED_MEMORY_RETRIEVAL_ENABLED !== "true") {
    return { memories: [], context: "", outcome: "disabled" };
  }
  if (request?.memoryEligibility?.checked !== true || request?.memoryEligibility?.allowed !== true) {
    return { memories: [], context: "", outcome: "eligibility_unverified" };
  }
  const workspaceId = request?.workspace?.id;
  const platform = request?.metadata?.platform;
  const actorId = request?.actor?.id;
  if (typeof workspaceId !== "string" || !workspaceId.trim() || !platform || !actorId) {
    return { memories: [], context: "", outcome: "missing_trusted_context" };
  }
  try {
    if (!await isSharedMemoryEligible({ workspaceId, platform, actorRef: `${platform}:${actorId}` })) {
      return { memories: [], context: "", outcome: "governance_not_eligible" };
    }
    return await retrieveSharedMemoryContext({ workspaceId, queryText });
  } catch (error) {
    logger.warn(`Shared memory retrieval skipped: category=${error?.name === "AbortError" ? "timeout" : "retrieval_error"}`);
    return { memories: [], context: "", outcome: "error" };
  }
}

export function getSharedMemoryExtractionQueueStats() {
  return queue.getStats();
}
