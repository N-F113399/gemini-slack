# Shared Memory Extraction (Phase F-2)

Phase F-2 adds provider-neutral extraction of durable workspace memories from the current user-authored message.

## Runtime behavior

- Extraction is scheduled only after the normal reply is successfully delivered.
- The extraction queue is detached from the reply path, bounded to 100 jobs, runs one job at a time, and limits each workspace to 10 jobs per minute.
- Source-message deduplication is bounded and retained for up to 24 hours.
- The extractor sends only the current user-authored text to the configured AI provider. It does not send attachments, URLs, search results, MCP results, assistant messages, or conversation summaries.
- The model returns strict JSON. Application code validates the schema, evidence excerpt, confidence, importance, privacy filters, and existing F-1 memory policy.
- New exact-key memories are inserted through the encrypted F-1 repository. A changed value for an existing key creates a pending update proposal; it never overwrites the active memory.
- Cross-key semantic contradiction detection is intentionally deferred. The first implementation matches exact normalized memory keys only.
- Provider calls time out after 20 seconds, abort the in-flight Gemini request, cap output at 1,024 tokens, and allow at most one fallback-model retry. Failures are best-effort and do not affect the already-delivered response.
- Logs contain outcome metadata only; message text, evidence, candidate content, decrypted memory, and raw provider errors are not logged.

## Production activation

`SHARED_MEMORY_EXTRACTION_ENABLED` defaults to disabled. Do not enable it in production during F-2.

The Slack adapter now derives a workspace scope from the signed Slack event envelope's `team_id` and namespaces it as `slack:<team_id>`. Missing workspace scope is a hard skip.

The adapter deliberately sets `memoryEligibility.checked=false` and `memoryEligibility.allowed=false`. This is a fail-closed placeholder until F-4 implements the user-facing notice and a trusted per-user opt-out check. The runtime requires both `checked=true` and `allowed=true`, in addition to the feature flag, before enqueueing a job. Do not change this gate manually or infer consent from message content.

## Environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `SHARED_MEMORY_EXTRACTION_ENABLED` | `false` | Global kill switch; leave disabled until F-4 |
| `SHARED_MEMORY_EXTRACTION_MIN_CONFIDENCE` | `0.85` | Minimum model confidence |
| `SHARED_MEMORY_EXTRACTION_MIN_IMPORTANCE` | `3` | Minimum importance |

No database migration or new dependency is required for F-2. Persistence reuses F-1 tables, encryption, and repository functions.
