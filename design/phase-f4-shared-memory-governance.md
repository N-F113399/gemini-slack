# Phase F-4: Shared Memory Transparency, Opt-out, and Governance

## Status and scope

This is a design-only proposal. It does not change runtime behavior, database schema, dependencies, deployment settings, or production feature flags.

Phase F-4 closes the production-safety gap left by F-1 through F-3: users must be informed before their messages contribute to workspace memory; each user must be able to opt out; and workspace-level activation plus restricted memory mutations must be controlled by verified workspace administrators.

The existing policy choices remain fixed:

- Management unit: one shared memory space per verified workspace.
- Extraction: automatic for eligible, non-sensitive durable facts after a successful reply.
- Retention: indefinite until an authorized deletion.
- Existing memory updates and deletion: restricted to verified workspace administrators.
- Opt-out: per user; an opted-out user receives neither memory extraction nor memory retrieval.
- Cross-platform sharing: disabled unless a future phase adds explicit verified workspace mapping.
- Production rollout: global kill switches remain disabled until an operator deliberately enables them.

## 1. Security and consent model

### 1.1 Three independent gates

Memory processing requires all three gates:

1. **Global operator kill switches**: `SHARED_MEMORY_EXTRACTION_ENABLED=true` and/or `SHARED_MEMORY_RETRIEVAL_ENABLED=true`. These are emergency and rollout controls, not user consent.
2. **Workspace administrator setting**: the verified workspace has explicitly enabled shared memory.
3. **User eligibility**: the user has received the current disclosure notice and has not opted out.

A failure, missing value, timeout, or ambiguous identity at any gate means no extraction and no retrieval. Normal chat continues.

Workspace enablement does not override either global kill switch or an individual opt-out. An administrator disabling the workspace immediately suspends both extraction and retrieval for every member.

### 1.2 Default behavior and first notice

- A new workspace has shared memory disabled.
- An administrator must enable it explicitly.
- After workspace enablement, each user is initially in `notice_pending`.
- On that user's next eligible Slack interaction, send a private ephemeral notice in the originating channel using Slack `chat.postEphemeral`.
- The notice must explain automatic extraction, workspace visibility, indefinite retention, the ability to opt out, and the fact that opting out stops future extraction and retrieval but does not delete existing shared memories.
- Mark the notice delivered only after Slack confirms successful delivery and the notice state is durably persisted.
- Do not extract from or retrieve for the message that triggered the first notice. Processing may begin on a later message.
- If the channel, user ID, Slack API, or database is unavailable, do not infer notice delivery. Retry on a later interaction and keep memory processing disabled for that user.
- Do not put the notice in a public channel message. Do not use a model-generated message as the disclosure.

The notice has a version identifier (for example, `shared-memory-v1`). A materially changed policy requires a new notice version and renewed delivery before processing resumes.

### 1.3 User opt-out and opt-in

Use private slash-command responses:

- `/gemini memory status`: show workspace state, notice state, and the caller's own opt-out state.
- `/gemini memory off`: immediately disable both extraction and retrieval for the caller in the current workspace.
- `/gemini memory on`: explicitly re-enable the caller after a previous opt-out, provided the current notice version has been delivered.
- `/gemini memory help`: explain the controls and scope.

Opt-out is effective as soon as the preference write succeeds. If the write fails, report that the setting could not be changed; do not claim success. The application must re-check eligibility for every incoming message rather than trusting a stale request flag.

Opt-out means:
- Do not extract new memories from this user's messages.
- Do not retrieve shared memories into this user's AI requests.
- Do not delete, hide, or rewrite memories already shared in the workspace.
- Do not change other users' preferences.

Previously created memories remain shared and available to other eligible workspace members. A user may request deletion through the workspace administrator; only a verified administrator can delete a shared record under the existing restricted-update policy.

### 1.4 Workspace-level controls

- `/gemini memory enable`: verified workspace administrator only.
- `/gemini memory disable`: verified workspace administrator only.
- `/gemini memory status`: available to all members, but only returns the current workspace and caller's own preference; do not disclose other members' opt-out states.

The workspace setting defaults to disabled. Enable/disable changes must be audited. Disabling takes effect on the next request after the setting is committed; no long-lived positive eligibility cache is allowed.

## 2. Trusted Slack identity and administrator authorization

### 2.1 Incoming identity

- Continue verifying all Slack Events API and slash-command requests with `SLACK_SIGNING_SECRET` and the raw request body.
- Derive workspace identity only from signed `team_id`, namespaced as `slack:<team_id>`.
- Derive actor identity only from signed `user_id`, namespaced as `slack:<user_id>`.
- Never trust `team_domain`, `user_name`, display names, channel names, message text, model output, or a caller-supplied role flag for authorization.
- Reject memory commands if `team_id` or `user_id` is missing.
- Slack Connect / external users must not be treated as members of the host workspace unless Slack's verified user response confirms workspace membership. Fail closed for stranger/foreign users.

### 2.2 Slack-native administrator verification

For this Slack-first phase, use Slack's `users.info` Web API with the bot token to verify the invoking user at the time of each privileged operation.

- Add the `users:read` bot OAuth scope and reinstall/re-authorize the Slack app where required.
- Request only the `user` object; do not request or persist email addresses or profile details.
- Accept administrator authority only when Slack returns `ok: true`, the returned `user.id` matches the signed `user_id`, the returned `user.team_id` matches the signed `team_id`, the user is not deleted/bot/guest/external, and at least one of `is_admin`, `is_owner`, or `is_primary_owner` is explicitly `true`.
- Missing role fields, API errors, timeout, scope errors, mismatched IDs, or unknown role semantics mean authorization denied.
- Do not infer admin status from Slack display names or from the user who installed the bot.
- Do not persist a permanent admin mapping. A short positive cache (maximum 60 seconds) may be used only if necessary for Slack API limits; privileged actions must fail closed on cache miss/API failure and cache invalidation must follow workspace disable/revocation events.
- Do not support Enterprise Grid organization-wide admin roles as workspace admins in this phase unless Slack's returned workspace-level role fields explicitly establish that authority.

This uses Slack's documented `users.info` method and `users:read` bot scope. See [users.info](https://docs.slack.dev/reference/methods/users.info/) and [users:read](https://docs.slack.dev/reference/scopes/users.read/).

### 2.3 Slash-command request handling

Slack slash commands are signed form-encoded POSTs. Keep `verifySlackSignature` on `/slack/commands` and preserve raw-body capture.

- Parse only the fixed `memory` command grammar; reject extra or malformed arguments.
- Always respond with an explicit `response_type: "ephemeral"`.
- Acknowledge within Slack's three-second deadline. Use bounded Slack API and database timeouts; if a privileged authorization check cannot finish safely within the request budget, return a retry message and do not execute the action.
- Never use `response_url` as an arbitrary destination; it is a Slack-provided capability and must only be used for the signed request's response when needed.
- Never send command results into the public channel.
- Rate-limit preference changes and privileged commands per workspace/actor.
- Do not log raw command text, response URLs, tokens, or personal preference state.

Slack documents the slash-command payload, signing expectations, and ephemeral response type in [Implementing slash commands](https://docs.slack.dev/interactivity/implementing-slash-commands/) and [Verifying requests](https://docs.slack.dev/authentication/verifying-requests-from-slack/).

## 3. Persistence model

Add two workspace-scoped tables through a new migration.

### 3.1 `shared_memory_workspace_settings`

One row per workspace:

| Column | Purpose |
| --- | --- |
| `workspace_id` text primary key | Verified, namespaced workspace ID |
| `enabled` boolean not null default false | Administrator-controlled workspace switch |
| `notice_version` text not null | Current required disclosure version |
| `updated_by_actor_ref` text null | Verified admin actor reference |
| `created_at`, `updated_at` | Timestamps |

The absence of a row means disabled. Do not auto-create an enabled row. Use an atomic upsert/RPC that records the setting change and its audit event together.

### 3.2 `shared_memory_user_preferences`

One row per user per workspace:

| Column | Purpose |
| --- | --- |
| `workspace_id` text not null | Exact workspace scope |
| `platform` text not null | `slack` for this phase |
| `actor_ref` text not null | Namespaced opaque platform user ID |
| `notice_version` text null | Disclosure version delivered |
| `notice_delivered_at` timestamptz null | Successful private notice delivery |
| `opted_out` boolean not null default false | Per-user opt-out |
| `updated_at` timestamptz not null | Preference update time |
| `updated_by_actor_ref` text null | User who changed the preference; normally the same actor |

Primary key: `(workspace_id, platform, actor_ref)`.

A missing preference row is not eligible: the user must receive the notice first. A row is eligible only if the workspace is enabled, `notice_version` equals the workspace's current version, `notice_delivered_at` is not null, and `opted_out=false`.

Store only IDs and state. Do not store email, display name, message text, IP address, or the full Slack user object.

### 3.3 Atomic operations and audit

Add narrowly scoped service-role-only SQL functions where multi-row atomicity is needed:

- Workspace enable/disable plus audit.
- User opt-out/opt-in plus audit.
- Claim/complete/release notice delivery, preventing concurrent duplicate notices while allowing retry after a bounded claim expiry.
- Reject proposal plus audit, since F-1 currently implements approval and deletion but not rejection.

Audit event types should include `workspace_memory_enabled`, `workspace_memory_disabled`, `user_memory_opted_out`, `user_memory_opted_in`, `user_memory_notice_delivered`, `memory_proposal_rejected`, and `memory_admin_action_denied` where appropriate. Audit rows must contain metadata only; never include memory content, command text, Slack tokens, or response URLs.

Keep RLS enabled. All repository operations must include exact `workspace_id`; service-role access does not remove the need for explicit tenant predicates. Revoke public/anon/authenticated execution on privileged RPCs and grant only to `service_role`.

## 4. Runtime eligibility contract

Replace the F-2/F-3 hard-coded Slack placeholder with a server-resolved eligibility check.

The Slack adapter supplies only trusted platform, workspace, actor, conversation, and message identifiers from the verified event envelope. A memory governance service then resolves:

```text
workspace exists and enabled
AND notice version delivered to this actor
AND actor is not opted out
AND global feature gate is enabled for the operation
```

The resulting request metadata must be generated by application code, not supplied by a platform payload or model. Prefer an immutable result with:
- `checked`: true only if all required state reads completed successfully.
- `allowed`: true only when every eligibility condition is satisfied.
- `reason`: a bounded internal enum (not user text).

On DB/API errors, return `checked=false, allowed=false`. Extraction and retrieval must independently retain their global environment kill switches. The eligibility lookup is shared, but operation-specific global flags remain independent.

Re-check eligibility at the point of extraction enqueue and retrieval. Do not rely on an earlier cached positive value across a preference change. A user opting out while a request is in flight must prevent new extraction jobs from being enqueued after the opt-out commit. Already-running extraction may finish only if it revalidates eligibility immediately before persistence; otherwise discard the candidate.

## 5. Notice delivery lifecycle

1. A verified user interacts with the bot in an enabled workspace.
2. Governance service detects missing/current-version notice.
3. The application sends a private `chat.postEphemeral` disclosure in the originating channel.
4. Only after Slack returns `ok: true`, persist the delivered notice version and timestamp.
5. Do not run extraction or retrieval for the triggering message.
6. A later message may be eligible, subject to opt-out and global flags.

Use a bounded notice claim to avoid duplicate ephemeral notices from concurrent messages. A failed Slack delivery or failed persistence must not mark the notice as delivered. If the process crashes between delivery and persistence, a duplicate notice on retry is acceptable; silently treating the user as notified is not.

The notice text must be versioned application-owned content, not generated by the AI model. Japanese is the initial locale; language negotiation/localization can be added later without changing the versioning contract.

## 6. Memory management commands

All responses are ephemeral and workspace-scoped. Command parsing and authorization live in application services, not in the HTTP route.

| Command | Access | Behavior |
| --- | --- | --- |
| `/gemini memory help` | Member | Explain policy and commands |
| `/gemini memory status` | Member | Workspace enabled state, caller's notice/opt-out state |
| `/gemini memory on` | Member | Clear caller's opt-out after current notice is delivered |
| `/gemini memory off` | Member | Opt caller out of both extraction and retrieval |
| `/gemini memory enable` | Workspace admin | Enable workspace memory; global flags still apply |
| `/gemini memory disable` | Workspace admin | Disable workspace extraction and retrieval |
| `/gemini memory list` | Eligible member | List a bounded page of active memories; private response |
| `/gemini memory proposals` | Workspace admin | List bounded pending proposals |
| `/gemini memory approve <proposal-id>` | Workspace admin | Approve a pending update using existing atomic approval path |
| `/gemini memory reject <proposal-id>` | Workspace admin | Reject a pending proposal and audit atomically |
| `/gemini memory delete <memory-id>` | Workspace admin | Delete an active memory through existing atomic deletion path |

Do not implement arbitrary SQL-like search, free-form query execution, or unbounded listing. IDs must be validated as UUIDs before repository access. Results must be paginated and capped, and must never reveal another workspace's records.

For `list` and `proposals`, return only the minimum fields needed (short ID, category, bounded content excerpt, status, timestamps). All content is displayed privately to the caller. Do not include provenance actor IDs or source message contents.

The existing repository already has workspace-scoped list, proposal approval, and deletion paths. F-4 must add rejection and command-safe result shaping. Any update/deletion still requires a verified administrator. Ordinary members cannot use a command to mutate shared memories.

## 7. Data lifecycle and deletion semantics

- Opt-out does not delete previously saved memories and does not change workspace visibility for other eligible members.
- Workspace disable suspends processing but retains records.
- Administrator deletion continues to use the F-1 deletion policy: remove content-bearing active, version, and pending-proposal data; retain only minimal metadata audit/tombstone state needed to prevent accidental resurrection.
- Ensure the existing deletion RPC is reviewed against version and proposal retention. A future backup restore must reapply deletion events before memory is re-enabled.
- No TTL or automatic expiration is introduced.
- No admin can access or change another workspace's data through IDs alone; every operation must require both workspace ID and authorized actor.

## 8. Provider-neutral architecture and module boundaries

Proposed modules (exact names may be refined during implementation):

- `src/services/memory/sharedMemoryGovernance.js`: workspace enablement, notice state, user opt-out, eligibility resolution.
- `src/repositories/sharedMemoryGovernanceRepository.js`: workspace settings and user preference persistence.
- `src/services/slackUserAuthorization.js`: Slack `users.info` lookup and native admin role validation.
- `src/services/memory/sharedMemoryCommandService.js`: command parsing, policy, authorization, and safe result shaping.
- `src/routes/slackCommand.js`: HTTP acknowledgement and ephemeral response only.
- `src/services/slackService.js`: bounded `chat.postEphemeral` support for disclosure delivery.
- `src/services/memory/sharedMemoryRuntime.js`: use the resolved eligibility contract for both extraction and retrieval.
- `src/repositories/sharedMemoryRepository.js`: add proposal rejection and any required bounded list support.

Keep all policy and repository logic platform-neutral where possible. Slack-specific admin role lookup and notice delivery remain in the Slack adapter/integration. Future Discord/LINE adapters must supply their own verified tenant identity, role lookup, private notice mechanism, and opt-out handling before they can be eligible.

## 9. Failure behavior and operational controls

- Missing Slack scopes, Slack API rate limits, API errors, user lookup errors, DB errors, invalid IDs, or timeouts fail closed for memory only.
- Normal AI chat remains available if governance services are unavailable.
- If a user preference update cannot be persisted, do not tell the user it succeeded.
- If workspace enable/disable cannot be persisted atomically, report failure and retain the previous state.
- Do not log message content, memory text, private notice body, response URL, access token, email, or full Slack user objects.
- Log only bounded event names, outcome categories, workspace-scoped opaque identifiers only if operationally necessary, and durations.
- Keep a global emergency kill switch independent from workspace settings and user preferences.
- Add metrics for eligibility allowed/denied reasons, notice delivery success/failure, opt-out changes, admin authorization outcomes, and command latency, without personal content.

## 10. Testing and acceptance criteria

### Identity and authorization
- Reject unsigned/stale Slack command requests.
- Reject missing/mismatched team or user IDs.
- Accept admin only from a successful `users.info` result with matching user/team IDs and explicit workspace admin/owner flags.
- Reject guests, bots, deleted users, external/stranger users, missing role flags, API failures, and timeouts.
- Prove a normal member cannot enable/disable workspace memory, approve/reject proposals, or delete memories.
- Prove a user cannot affect another user's preference.

### Notice and opt-out
- New workspace is disabled by default.
- Enabled workspace user without current notice is ineligible.
- Notice is private and versioned; failed delivery/persistence does not mark it delivered.
- Concurrent first messages do not cause unsafe eligibility; duplicate notices are acceptable only after crash/retry.
- First notice-triggering message is never extracted or augmented with retrieved memory.
- Opt-out immediately disables both retrieval and extraction.
- Opt-in requires the current notice version.
- Opt-out does not delete existing memories or alter other users' access.
- A new notice version makes users ineligible until the new notice is delivered.

### Workspace isolation and mutations
- Every preference, workspace setting, proposal, and memory query is workspace-scoped.
- Workspace disable suspends both memory paths.
- Approve/reject/delete require verified admin and are atomic with audit.
- Rejected proposals never alter active memory.
- IDs from another workspace return no record and cannot mutate it.
- Audit events contain metadata only.

### Runtime and compatibility
- Both memory global kill switches remain independent and default false.
- Governance DB/API failure fails closed for memory but normal chat continues.
- Extraction revalidates before persistence to close opt-out races.
- Retrieval revalidates for each request; no stale positive eligibility cache.
- SearchService, MCP, provider abstraction, and ordinary chat behavior remain unchanged.
- No new AI provider, vector database, or cross-platform mapping.
- CI runs `npm ci`, `npm run check`, and `npm test`.

## 11. Rollout plan

1. Apply the F-4 migration in a non-production Supabase environment.
2. Add the Slack `users:read` bot scope and reinstall/re-authorize the app.
3. Keep both global memory flags disabled; deploy and verify governance commands and notices.
4. Enable one isolated test workspace using an administrator account.
5. Verify private notice delivery, user opt-out/on, workspace disable, and admin authorization with test users.
6. Enable extraction only after all acceptance criteria pass; verify extraction without enabling retrieval first.
7. Enable retrieval separately and verify an opted-out user receives no memory context.
8. Expand workspace rollout only after logs/metrics confirm fail-closed behavior.

No production feature flag should be enabled merely because CI passes.

## 12. Deferred

- Cross-platform canonical workspace mapping.
- Discord/LINE-specific roles, consent, and private notice delivery.
- Enterprise Grid organization-wide admin delegation.
- A web-based admin console or Slack modal UI.
- Embeddings/vector search and semantic contradiction detection.
- Automatic deletion of memories when their source user opts out.
- User-facing self-service deletion of workspace-shared memories.
- Automatic expiry/TTL, which conflicts with the selected indefinite-retention policy.

## 13. Official Slack references

- [Slack users.info](https://docs.slack.dev/reference/methods/users.info/) — `users:read` scope and workspace role fields.
- [Slack users:read scope](https://docs.slack.dev/reference/scopes/users.read/) — bot-token scope required for user lookup.
- [Implementing slash commands](https://docs.slack.dev/interactivity/implementing-slash-commands/) — signed request payload, three-second acknowledgement, and ephemeral response type.
- [Verifying requests from Slack](https://docs.slack.dev/authentication/verifying-requests-from-slack/) — signing-secret verification.

## 14. Acceptance summary

Phase F-4 makes the existing automatic shared memory system governable: workspace administrators explicitly enable it; each user receives a private disclosure and can opt out of both contribution and retrieval; privileged memory changes require live platform-verified administrator authorization; and every operation remains workspace-scoped, audited, bounded, and fail-closed. Global operator kill switches remain independent and disabled by default.