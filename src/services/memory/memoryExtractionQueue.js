const DEFAULT_MAX_QUEUE_SIZE = 100;
const DEFAULT_MAX_CONCURRENCY = 1;
const DEFAULT_WORKSPACE_WINDOW_MS = 60_000;
const DEFAULT_MAX_JOBS_PER_WORKSPACE = 10;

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
  const seen = new Set();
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
      const key = `${job.platform}:${job.workspaceId}:${job.messageId}`;
      if (seen.has(key)) return { accepted: false, reason: "duplicate" };
      if (pending.length + active >= maxQueueSize) return { accepted: false, reason: "queue_full" };

      const now = Date.now();
      const recent = (workspaceJobs.get(job.workspaceId) || [])
        .filter(timestamp => now - timestamp < workspaceWindowMs);
      if (recent.length >= maxJobsPerWorkspace) return { accepted: false, reason: "workspace_rate_limited" };

      recent.push(now);
      workspaceJobs.set(job.workspaceId, recent);
      seen.add(key);
      pending.push({ ...job });
      pump();
      return { accepted: true };
    },
    getStats() {
      return Object.freeze({ pending: pending.length, active, deduplicated: seen.size });
    },
  });
}
