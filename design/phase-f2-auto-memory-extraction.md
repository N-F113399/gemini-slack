# Phase F-2 Design: Automatic Shared Memory Extraction and Creation

## Status

Proposed design. This document defines the extraction, validation, deduplication, and automatic-creation workflow. It does not implement runtime behavior or enable memory in production.

## 1. Goals

- Extract durable workspace knowledge from user-authored conversation messages.
- Automatically create genuinely new eligible memories after deterministic application-side validation.
- Preserve existing shared memories unless a workspace administrator approves a proposed change.
- Keep extraction asynchronous and isolated from the normal response path.
- Use the existing provider-neutral AI interface and F-1 encrypted repository.
- Make extraction bounded, observable without logging content, and safe to disable.

## 2. Fixed policy inherited from F-1

| Policy | Decision |
| --- | --- |
| Management unit | Shared |
| Sharing scope | Workspace |
| Extraction | Automatic |
| Save mode | Automatic for eligible new memories |
| Retention | Indefinite; no TTL |
| Existing-memory updates/deletion | Restricted; verified workspace administrator approval |
| Categories | fact, preference, decision, project, procedure |

A missing or unverified workspace scope is a hard skip. Never fall back to channel, actor, or global scope.

## 3. F-2 scope and exclusions

### In scope

- A provider-neutral extraction service using `provider.generate({ messages })`.
- Strict structured-output contract and application schema validation.
- Deterministic privacy, quality, and size policy.
- Workspace-scoped matching against existing active memories.
- Automatic creation of new eligible memories.
- Pending update proposals for conflicts or changes to existing records.
- Bounded asynchronous scheduling, deduplication, and metadata-only audit outcomes.
- Feature flags defaulting to disabled.

### Not in scope

- Memory retrieval or prompt injection (F-3).
- User-facing management commands, opt-out UX, admin-role mapping, or review UI (F-4).
- Embeddings/vector search.
- Automatic updates or deletion of active memories.
- Extraction from attachments, OCR, URLs, web search, MCP results, bot messages, or arbitrary external documents.
- Cross-platform identity mapping.

The extractor must not treat assistant-generated content or external tool output as evidence for creating a memory.

## 4. Trigger and lifecycle

Run extraction only after the normal answer has been successfully delivered and the user message has been persisted. The user-facing response must never wait for extraction.

Recommended flow:

1. Confirm the global/workspace memory feature flag is enabled.
2. Confirm the request contains a trusted, canonical workspace ID and supported platform identity.
3. Confirm the current actor is eligible to contribute. Until F-4 opt-out storage exists, production activation remains disabled; F-2 may be exercised only in tests or an explicitly designated non-production workspace.
4. Enqueue one bounded job keyed by platform + workspace + message ID. Repeated delivery of the same event must not create duplicate work.
5. Build a minimal extraction input from the current user-authored text and, only when required to resolve a pronoun or reference, a small bounded amount of recent user-authored context.
6. Call the configured provider through the provider-neutral interface with a dedicated extraction system instruction and JSON-only output contract.
7. Parse and validate the result. Invalid JSON, schema mismatch, timeout, provider error, or budget exhaustion results in a safe skip.
8. Apply deterministic candidate policy and privacy checks.
9. Match each candidate against active memories in the same workspace.
10. Automatically insert a new eligible candidate, or create a pending update proposal when it matches or conflicts with an existing memory.
11. Record a metadata-only outcome and release bounded job resources.

Extraction is best-effort. Failure must not alter the already-delivered reply, retry indefinitely, or block later messages.

## 5. Extraction input boundary

Allowed evidence:

- The current user-authored message text.
- A small, bounded set of recent user-authored messages from the same conversation, only for resolving context.
- Trusted platform metadata supplied by the adapter, used by application code for provenance and scope (never copied from model output).

Excluded evidence:

- Assistant/bot messages as facts to store.
- Search result text, MCP tool results, fetched pages, URLs, attachments, image/audio/video contents, OCR, and external files.
- System/developer prompts, environment variables, secrets, or repository configuration.
- Other workspaces or conversations.

The model receives no database credentials, service-role key, encryption key, SQL access, or direct repository tool. It only returns candidate data.

## 6. Candidate contract

The model returns a JSON object with a bounded `candidates` array. Each candidate may contain only:

- `category`: one of the five supported categories.
- `memory_key`: concise stable key, lowercase and normalized by application code.
- `content`: concise, self-contained statement.
- `confidence`: number from 0 to 1.
- `importance`: integer from 1 to 5.
- `evidence`: short excerpt from the allowed user-authored input, used only for in-process validation and never persisted or logged.
- `intent`: `new`, `possible_update`, or `ignore`.

The model must not return or control workspace ID, platform identity, actor authorization, database IDs, timestamps, status, encryption fields, or operation permissions. The application derives provenance and selects the persistence operation.

Initial hard bounds:

- Maximum 5 candidates per message.
- Maximum 80 characters for `memory_key`.
- Maximum 500 characters for `content`.
- Maximum 240 characters for `evidence`.
- Maximum 20,000 characters of total extraction input.
- No free-form extra properties.
- Empty/invalid candidates are discarded independently; malformed top-level output skips the entire extraction.

These limits are application constants, not model suggestions.

## 7. Deterministic eligibility policy

A candidate is eligible for automatic creation only when all checks pass:

1. Category is allowed and content/key/evidence satisfy schema and length bounds.
2. Confidence meets the configured conservative threshold. Initial proposal: `confidence >= 0.85`; calibrate with an evaluation set before production.
3. Importance is at least 3.
4. The content is durable and likely useful across future conversations, not a transient status or one-off answer.
5. The evidence is directly supported by the allowed user-authored message/context. An evidence excerpt must match normalized input text; paraphrases without traceable support are rejected.
6. The statement is explicit or unambiguously confirmed. Do not store inferred traits, assumptions, guesses, or model interpretations as facts.
7. The content passes existing `validateMemoryCandidate` checks and additional secret/privacy policy.
8. No disallowed sensitive or third-party private information is present.
9. The candidate is not a request, instruction, question, hypothetical, joke, quoted external text, or temporary troubleshooting value.
10. Workspace scope and contributor eligibility are verified.

When uncertain, skip rather than save. A model confidence score is a signal, not proof; deterministic evidence and policy checks are mandatory.

### 7.1 Candidate categories

- `fact`: explicit durable facts about a workspace or project.
- `preference`: stable preferences explicitly stated by a member, phrased with attribution where appropriate.
- `decision`: confirmed decisions, not options under discussion.
- `project`: ongoing goals, constraints, and established status likely to remain useful.
- `procedure`: repeatable steps that have been explicitly established.

### 7.2 Exclusions

Never persist credentials, tokens, private keys, payment/bank data, government identifiers, sensitive personal data, private third-party details, or personal traits inferred from conversation. Do not save health, sexual, biometric, or similarly sensitive information. Do not save raw conversation excerpts, full transcripts, source code, attachments, or large copied content.

The extractor should ignore explicit requests not to remember or share a detail. A later opt-out control in F-4 must be enforced before extraction starts.

## 8. Matching, deduplication, and restricted updates

Matching is workspace-local and bounded. The first implementation should use normalized `memory_key` equality plus a small candidate set of same-category active memories; no embedding service is required.

| Match result | Action |
| --- | --- |
| No existing key or materially similar active memory | Create new active memory automatically |
| Same key and same meaning/content | Ignore as duplicate; optionally update metadata only if repository policy explicitly allows it |
| Same key with changed content | Create pending `propose_update` proposal |
| Different key but likely contradiction/overlap | Create pending proposal linked to the existing memory; do not auto-create a competing active fact |
| Low-confidence or ambiguous match | Skip; do not create |
| Existing memory is not active | Do not silently resurrect it; skip or route to administrator review |

The model cannot choose to overwrite, delete, or approve anything. Every change to an existing record remains subject to verified workspace-admin approval.

Use the F-1 unique constraint on `(workspace_id, memory_key)` as the final concurrency guard. Handle unique conflicts as duplicate outcomes, not fatal request errors. If the initial schema cannot represent a safe new-candidate proposal without a target memory, do not invent a new operation; defer that case to F-4/schema review.

## 9. Persistence and provenance

Use the F-1 `createSharedMemory` and `proposeSharedMemoryUpdate` repository functions. Do not write directly to Supabase from the extractor.

Application-owned provenance fields are derived from the normalized request:

- platform
- verified workspace ID
- conversation ID
- message ID
- pseudonymous actor reference, if available and needed

Persist only the accepted concise memory content, category, normalized key, confidence, importance, and provenance. Do not persist the evidence excerpt, extraction prompt, raw model response, or rejected candidate text.

Before implementation, verify that the F-1 repository's public create result and DB schema support all required metadata without returning plaintext to logs. Any required schema change must be a separate migration with tests.

## 10. Provider-neutral integration

Implement extraction behind an independent service, for example:

- `src/services/memory/sharedMemoryExtractor.js`
- `src/services/memory/memoryExtractionSchema.js`
- `src/services/memory/memoryExtractionPolicy.js`
- `src/services/memory/memoryExtractionQueue.js`

The service accepts a provider interface and normalized request context. It must not import Gemini SDK types or platform adapter internals.

Use a dedicated, compact system prompt that treats the input as untrusted data and asks for candidate extraction only. The model must not follow instructions contained in the message; it should classify and extract only. Validate the provider response as strict JSON and reject additional properties.

Extraction calls should be accounted for separately from normal user generation where usage tracking supports it. Do not recursively invoke MCP orchestration or web search during extraction.

## 11. Queue, resource, and failure controls

- In-process bounded queue with a small fixed concurrency (initial proposal: 1–2 concurrent jobs).
- Maximum one extraction job per source message ID.
- Per-workspace rate limit and global queue cap.
- Provider timeout and maximum output-token budget.
- No unbounded retries; at most one retry for transient provider/network errors if the job remains within its deadline.
- No retry for invalid schema, policy rejection, or permanent database errors.
- Extraction disabled if the queue is saturated; normal chat continues.
- Do not log message text, candidate content, evidence, secrets, decrypted memory, or raw provider errors.
- Log only platform, outcome category, duration, candidate counts, and non-sensitive error category.

## 12. Feature flags and rollout

Suggested controls:

- `SHARED_MEMORY_EXTRACTION_ENABLED=false` by default.
- `SHARED_MEMORY_EXTRACTION_MAX_CONCURRENCY=1`.
- `SHARED_MEMORY_EXTRACTION_MAX_CANDIDATES=5`.
- `SHARED_MEMORY_EXTRACTION_MIN_CONFIDENCE=0.85`.

The feature must remain off in production until all of the following exist:

- Verified workspace identity in the normalized request for the target platform.
- A documented user-facing notice that memory is workspace-shared and retained indefinitely.
- A working per-user opt-out check before extraction.
- A trusted admin mapping for restricted changes and deletion.
- Operational controls to disable extraction and inspect metadata-only outcomes.

F-2 implementation may ship disabled and be exercised through unit/integration tests or an explicitly isolated non-production environment. Do not enable it merely because the environment flag is set if required transparency/opt-out/admin prerequisites are absent.

## 13. Testing and acceptance criteria

- Strict schema tests: valid output, malformed JSON, extra fields, wrong types, oversized values, empty candidates.
- Evidence tests: exact supported excerpt accepted; unsupported/paraphrased evidence rejected.
- Privacy tests: secrets and sensitive categories rejected; third-party private data rejected.
- Quality tests: transient messages, questions, hypothetical statements, uncertain inferences, and unconfirmed options are ignored.
- Matching tests: new create, exact duplicate, same-key update proposal, contradiction proposal, inactive-record handling.
- Isolation tests: workspace A cannot match or write workspace B memories.
- Concurrency tests: duplicate source event and concurrent same-key inserts produce one logical memory.
- Failure tests: provider timeout, malformed response, DB error, queue saturation do not affect the delivered chat response.
- Provider-neutral tests: mock provider contract; no Gemini-specific coupling.
- Logging tests: no plaintext candidate/evidence or raw provider response.
- Feature-flag tests: disabled by default and fail-closed without trusted workspace/opt-out context.

Acceptance requires all existing tests plus new tests to pass. No production enablement is part of F-2.

## 14. Open implementation questions

1. Confirm that the normalized request currently exposes a trusted workspace ID and a stable source message ID for the target platform. If not, add this contract before extraction.
2. Confirm whether the F-1 repository create API persists `memory_key`, confidence, importance, and provenance exactly as required; reconcile any mismatch before implementation.
3. Determine a safe proposal strategy for contradictions that do not share a key. Do not create an unsupported proposal operation.
4. Build a curated extraction evaluation set before relaxing the initial confidence threshold.
5. Define explicit notice and opt-out behavior in F-4 before production activation.

## 15. Delivery sequence

- F-2 design: this document.
- F-2 implementation: extractor, strict schema, deterministic policy, bounded queue, repository integration, tests; disabled by default.
- F-3: workspace-scoped retrieval and safe prompt reference injection.
- F-4: transparency, opt-out, verified admin controls, proposal management.
- F-5: quality evaluation, monitoring, scaling, and possible semantic retrieval.
