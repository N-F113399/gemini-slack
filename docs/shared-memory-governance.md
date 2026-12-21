# Shared Memory Governance (Phase F-4)

Phase F-4 adds Slack user transparency, opt-out controls, workspace enablement, and live administrator verification.

## Runtime gates

Memory processing requires all of the following:

1. The relevant global kill switch is enabled: `SHARED_MEMORY_EXTRACTION_ENABLED=true` for extraction or `SHARED_MEMORY_RETRIEVAL_ENABLED=true` for retrieval.
2. The Slack workspace has explicitly enabled shared memory with `/gemini memory enable`.
3. The user has received the current private notice and has not opted out.

Missing rows and database/API errors fail closed. Normal chat continues when memory governance is unavailable. The first message that triggers the private notice is not used for extraction or retrieval. Workspace disablement and per-user opt-out are rechecked before retrieval and before each extraction persistence operation.

## Slack commands

- `/gemini memory help`: show commands.
- `/gemini memory status`: show workspace/user/notice state.
- `/gemini memory off`: stop this user's extraction and retrieval. Existing shared memories are not deleted.
- `/gemini memory on`: opt back in. Workspace enablement and current notice are still required.
- `/gemini memory list`: privately list up to 20 active workspace memories.
- Workspace admins only: `enable`, `disable`, `proposals`, `approve <UUID>`, `reject <UUID>`, and `delete <UUID>`.

Slash-command responses are ephemeral. Admin operations call Slack `users.info` at operation time and require `users:read`. The returned user ID and team ID must match the signed slash-command payload, and the account must have an explicit workspace admin/owner role. Guests, bots, deleted accounts, identity mismatches, missing role data, and API errors are denied.

## Slack app scopes

Add the bot token scope `users:read` for live administrator checks. The bot also needs permission to post ephemeral messages in the relevant conversations. Reinstall the app after changing scopes.

## Database migration

Apply `supabase/migrations/20261221000100_add_shared_memory_governance.sql` after the F-1 and F-3 migrations. It creates workspace settings and per-user preferences, plus atomic RPCs for workspace enablement, opt-out, notice delivery, and proposal rejection. RLS is enabled and the RPCs are executable only by `service_role`.

## Rollout

Keep both global memory flags false initially. Apply the migration, add the Slack scope, deploy, then test in a non-production workspace:

1. Enable memory as a workspace admin.
2. Confirm a user receives the private notice and the triggering message is not stored/retrieved.
3. Confirm `status`, `off`, and `on` behavior.
4. Confirm a non-admin cannot enable/disable the workspace or review/delete memory.
5. Confirm workspace disablement and user opt-out stop both retrieval and extraction.
6. Enable extraction and retrieval independently only after the above checks.

No memory feature is globally enabled by this migration. Cross-platform identity mapping, Discord/LINE governance, Enterprise Grid org-wide roles, and a web admin console remain out of scope.
