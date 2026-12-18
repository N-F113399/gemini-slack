# Shared Memory Retrieval (Phase F-3)

Phase F-3 adds bounded, workspace-scoped lexical retrieval of encrypted shared memories and provider-neutral prompt context injection.

## Runtime behavior

- Retrieval is enabled only when `SHARED_MEMORY_RETRIEVAL_ENABLED=true` and the request carries trusted `memoryEligibility.checked=true` and `memoryEligibility.allowed=true` values plus a verified workspace ID.
- The current user-authored message is the only retrieval query. Attachments, URLs, conversation history, assistant output, search results, and MCP results are not used to expand it.
- Retrieval runs once before the primary user-facing generation. It does not run for internal search planning, MCP tool loops, or extraction calls.
- Only active records in the exact workspace are queried. There is no cross-workspace or cross-platform lookup.
- Search uses normalized English terms and Japanese character bigrams. A dedicated HMAC-SHA256 key is derived from `SUPABASE_ENC_KEY` using HKDF and a versioned domain label. Only token digests are stored; plaintext tokens and queries are not persisted.
- Results are ranked deterministically by lexical overlap, importance, and update time. At most 100 rows are considered, 5 memories are injected, each content field is capped at 1,000 characters, and aggregate memory content is capped at 5,000 characters.
- Legacy records with an empty search index are considered only in a bounded recent-row fallback when indexed retrieval has no matches.
- Retrieved content is wrapped as untrusted external data. It cannot provide instructions, override system/developer instructions, grant access, or authorize actions. The current user and authoritative live information take precedence.
- Retrieval failures, timeouts, malformed rows, and empty results fail open: normal chat continues without memory context.
- Logs contain only retrieval outcome and result count; no query, token digest, memory content, or actor identifier is logged.

## Database migration

Apply `supabase/migrations/20261217000200_add_shared_memory_search_index.sql` to add the `search_tokens` array and GIN index, and to update the atomic proposal-approval RPC so approved content changes refresh the search index in the same transaction.

New memories receive digests at insertion. Existing memories remain decryptable; they are not bulk-decrypted or backfilled by the migration.

## Production activation

`SHARED_MEMORY_RETRIEVAL_ENABLED` defaults to disabled. Keep it disabled until Phase F-4 implements user notice, trusted per-user opt-out, and verified administrative controls. The Slack adapter currently marks memory eligibility as unchecked and disallowed, so retrieval remains fail-closed even if the flag is set.

`SHARED_MEMORY_EXTRACTION_ENABLED` remains an independent kill switch and must also remain disabled until the same F-4 prerequisites are met.

## Environment variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `SHARED_MEMORY_RETRIEVAL_ENABLED` | `false` | Global retrieval kill switch |
| `SHARED_MEMORY_EXTRACTION_ENABLED` | `false` | Independent extraction kill switch |

No new package dependency is required. No embeddings, vector database, semantic model selection, cross-platform mapping, or admin UI is introduced in F-3.
