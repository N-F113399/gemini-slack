import test from "node:test";
import assert from "node:assert/strict";
import { parseMemoryExtractionResponse } from "../src/services/memory/memoryExtractionSchema.js";
import { evaluateMemoryExtractionCandidate } from "../src/services/memory/memoryExtractionPolicy.js";
import { extractSharedMemories } from "../src/services/memory/sharedMemoryExtractor.js";
import { createMemoryExtractionQueue } from "../src/services/memory/memoryExtractionQueue.js";
import { enqueueSharedMemoryExtraction } from "../src/services/memory/sharedMemoryRuntime.js";

const candidate = {
  category: "preference",
  memory_key: "team.language",
  content: "The team uses TypeScript for backend services.",
  confidence: 0.95,
  importance: 4,
  evidence: "We use TypeScript for backend services.",
  intent: "new",
};

test("memory extraction schema accepts only bounded candidate fields", () => {
  assert.deepEqual(parseMemoryExtractionResponse(JSON.stringify({ candidates: [candidate] })), [candidate]);
  assert.throws(() => parseMemoryExtractionResponse('{"candidates":[],"workspaceId":"attacker"}'));
  assert.throws(() => parseMemoryExtractionResponse("not json"));
  assert.deepEqual(parseMemoryExtractionResponse(JSON.stringify({
    candidates: [{ ...candidate, extra: "not allowed" }],
  })), []);
});

test("memory extraction policy requires exact user-authored evidence and durable content", () => {
  assert.equal(evaluateMemoryExtractionCandidate(candidate, "We use TypeScript for backend services.").eligible, true);
  assert.equal(evaluateMemoryExtractionCandidate(candidate, "We use Java for backend services.").reason, "unsupported_evidence");
  assert.equal(evaluateMemoryExtractionCandidate({
    ...candidate, content: "The user's password is secret123",
  }, candidate.evidence).reason, "sensitive_content");
  assert.equal(evaluateMemoryExtractionCandidate({
    ...candidate, content: "The team might use TypeScript.",
  }, candidate.evidence).reason, "transient_or_uncertain");
  assert.equal(evaluateMemoryExtractionCandidate({
    ...candidate, content: "The user has a medical condition.",
  }, candidate.evidence).reason, "sensitive_content");
  assert.equal(evaluateMemoryExtractionCandidate(candidate, "Please do not remember this. We use TypeScript for backend services.").reason, "explicit_no_memory_request");
});

test("extractor creates new memories and proposes same-key changes without overwriting", async () => {
  const calls = [];
  let memories = [];
  const repository = {
    async listSharedMemories() { return memories; },
    async createSharedMemory(input) {
      calls.push(["create", input]);
      const memory = { id: "mem-1", memoryKey: input.candidate.memory_key, content: input.candidate.content };
      memories = [memory];
      return memory;
    },
    async proposeSharedMemoryUpdate(input) {
      calls.push(["propose", input]);
      return { id: "proposal-1" };
    },
  };
  const provider = {
    async generate() {
      return { content: JSON.stringify({ candidates: [candidate] }) };
    },
  };
  const source = { platform: "slack", conversationId: "C1", messageId: "M1", actorRef: "slack:U1" };
  const first = await extractSharedMemories({
    provider, workspaceId: "slack:T1", userText: candidate.evidence, source, repository,
  });
  assert.equal(first.created, 1);
  assert.equal(calls[0][0], "create");

  const updatedCandidate = {
    ...candidate,
    content: "The team uses TypeScript and Node.js for backend services.",
    evidence: "We use TypeScript for backend services.",
    intent: "possible_update",
  };
  const updateProvider = {
    async generate() { return { content: JSON.stringify({ candidates: [updatedCandidate] }) }; },
  };
  const second = await extractSharedMemories({
    provider: updateProvider, workspaceId: "slack:T1", userText: candidate.evidence, source, repository,
  });
  assert.equal(second.proposed, 1);
  assert.equal(calls[1][0], "propose");
  assert.equal(calls[1][1].memoryId, "mem-1");
});

test("extractor requires verified workspace and stable source identifiers", async () => {
  await assert.rejects(() => extractSharedMemories({
    provider: { generate: async () => ({ content: '{"candidates":[]}' }) },
    workspaceId: null,
    userText: "hello",
    source: { platform: "slack", messageId: "M1" },
  }), /workspaceId/);
});

test("queue deduplicates source messages, bounds work, and limits workspace rate", async () => {
  let release;
  const started = new Promise(resolve => { release = resolve; });
  let processed = 0;
  const queue = createMemoryExtractionQueue({
    processor: async () => { processed += 1; await started; return { outcome: "completed" }; },
    maxQueueSize: 1,
    maxJobsPerWorkspace: 1,
    logger: { info() {}, warn() {} },
  });
  const job = { workspaceId: "slack:T1", messageId: "M1", platform: "slack" };
  assert.deepEqual(queue.enqueue(job), { accepted: true });
  assert.deepEqual(queue.enqueue(job), { accepted: false, reason: "duplicate" });
  assert.deepEqual(queue.enqueue({ ...job, messageId: "M2" }), { accepted: false, reason: "queue_full" });
  release();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(processed, 1);
  assert.deepEqual(queue.enqueue({ ...job, messageId: "M2" }), {
    accepted: false, reason: "workspace_rate_limited",
  });
});

test("runtime remains fail-closed until contributor opt-out eligibility is verified", async () => {
  const previous = process.env.SHARED_MEMORY_EXTRACTION_ENABLED;
  process.env.SHARED_MEMORY_EXTRACTION_ENABLED = "true";
  try {
    const result = await enqueueSharedMemoryExtraction({
      request: {
        workspace: { id: "slack:T1" },
        actor: { id: "U1" },
        message: { id: "M1" },
        metadata: { platform: "slack" },
        memoryEligibility: { checked: false, allowed: false },
      },
      provider: { generate: async () => ({ content: '{"candidates":[]}' }) },
      userText: "A stable fact.",
    });
    assert.deepEqual(result, { accepted: false, reason: "eligibility_unverified" });
  } finally {
    if (previous === undefined) delete process.env.SHARED_MEMORY_EXTRACTION_ENABLED;
    else process.env.SHARED_MEMORY_EXTRACTION_ENABLED = previous;
  }
});
