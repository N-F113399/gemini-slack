const DEFAULT_MAX_QUEUE_SIZE = 100;
const DEFAULT_MAX_CONCURRENCY = 1;
const DEFAULT_WORKSPACE_WINDOW_MS = 60_000;
const DEFAULT_MAX_JOBS_PER_WORKSPACE = 10;
const DEDUPE_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_DEDUPE_KEYS = 10_000;
const MAX_TRACKED_WORKSPACES = 1_000;

export function createMemoryExtractionQueue({
  processor,
  maxQueueSize = DEFAULT_MAX_QUEUE_SIZE,
  concurrency = DEFAULT_MAX_CONCURRENCY,
  maxJobsPerWorkspace = DEFAULT_MAX_JOBS_PER_WORKSPACE,
  workspaceWindowMs = DEFAULT_WORKSPACE_WINDOW_MS,
  logger = { info() {}, warn() {}, error() {} },
} = {}) {
  if (typeof processor !== "function") throw new TypeError("processor must be a function");
  if (!Number.isInteger(maxQueueSize) || maxQueueSize < 1) throw new TypeError("maxQueueSize must be positive");
  if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > 2) throw new TypeError("concurrency must be 1 or 2");

  const pending = [];
  const seen = new Map();
  const workspaceJobs = new Map();
  let active = 0;

  function pump() {
    while (active < concurrency && pending.length > 0) {
      const job = pending.shift();
      active += 1;
      Promise.resolve()
        .then(() => processor(job))
        .then(result => {
          logger.info(`Shared memory extraction completed: platform=${job.platform} outcome=${result?.outcome || "completed"} created=${result?.created || 0} proposed=${result?.proposed || 0} ignored=${result?.ignored || 0}`);
        })
        .catch(error => {
          logger.warn(`Shared memory extraction failed: category=${error?.code || "processing_error"}`);
        })
        .finally(() => {
          active -= 1;
          pump();
        });
    }
  }

  return Object.freeze({
    enqueue(job) {
      if (!job || typeof job.workspaceId !== "string" || !job.workspaceId
        || typeof job.messageId !== "string" || !job.messageId
        || typeof job.platform !== "string" || !job.platform) return { accepted: false, reason: "invalid_scope" };

      const now = Date.now();
      for (const [seenKey, timestamp] of seen) {
        if (now - timestamp >= DEDUPE_TTL_MS) seen.delete(seenKey);
        else break;
      }
      const key = `${job.platform}:${job.workspaceId}:${job.messageId}`;
      if (seen.has(key)) return { accepted: false, reason: "duplicate" };
      if (pending.length + active >= maxQueueSize) return { accepted: false, reason: "queue_full" };

      for (const [workspaceKey, timestamps] of workspaceJobs) {
        const activeTimestamps = timestamps.filter(timestamp => now - timestamp < workspaceWindowMs);
        if (activeTimestamps.length === 0) workspaceJobs.delete(workspaceKey);
        else workspaceJobs.set(workspaceKey, activeTimestamps);
      }
      const recent = (workspaceJobs.get(job.workspaceId) || [])
        .filter(timestamp => now - timestamp < workspaceWindowMs);
      if (recent.length >= maxJobsPerWorkspace) return { accepted: false, reason: "workspace_rate_limited" };

      recent.push(now);
      workspaceJobs.delete(job.workspaceId);
      workspaceJobs.set(job.workspaceId, recent);
      while (workspaceJobs.size > MAX_TRACKED_WORKSPACES) workspaceJobs.delete(workspaceJobs.keys().next().value);
      seen.set(key, now);
      while (seen.size > MAX_DEDUPE_KEYS) seen.delete(seen.keys().next().value);
      pending.push({ ...job });
      pump();
      return { accepted: true };
    },
    getStats() {
      return Object.freeze({ pending: pending.length, active, dedupeEntries: seen.size });
    },
  });
}
