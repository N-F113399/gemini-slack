# Multi-Channel Application, AI Provider, and MCP Architecture

## Status

Proposed design. This document is intended to be reviewed before implementation.

## 1. Context

The application currently receives requests through Slack and uses Gemini as its LLM provider. The application already separates several responsibilities (conversation handling, content resolution and processing, search, Gemini integration, persistence, rate limiting, and usage tracking), but the request orchestration and platform-facing behavior are still Slack-oriented.

The next direction is to:

1. Make the same assistant available from Slack, Discord, LINE, and potentially other chat platforms.
2. Keep the application core independent of any chat platform.
3. Allow additional LLM providers to be introduced without rewriting conversation and channel logic.
4. Allow the assistant to use external tools through MCP (Model Context Protocol).
5. Preserve existing behavior while introducing these extension points incrementally.

The first target is one shared assistant behavior across all supported chat platforms. Platform-specific policies or different assistant profiles may be added later through configuration, but are not part of the initial scope.

## 2. Goals

- Support multiple chat platforms through replaceable channel adapters.
- Normalize inbound messages and platform context into an application-level request model.
- Keep conversation orchestration, content processing, search decisions, tool orchestration, and usage accounting in a platform-neutral application layer.
- Hide Gemini-specific request/response formats behind an AI provider contract.
- Support multiple AI providers concurrently in the future, with provider selection driven by configuration or routing policy.
- Integrate MCP servers through a reusable MCP client layer rather than embedding MCP behavior in a channel adapter or a specific LLM provider.
- Preserve platform-specific capabilities where necessary without leaking platform SDK objects into the core.
- Keep existing Slack behavior and data compatibility during migration.
- Make provider, channel, and tool failures observable and independently testable.

## 3. Non-Goals

The initial implementation will not:

- Implement every chat platform at once. Slack remains the first and reference adapter.
- Require the same conversation history to be shared automatically across different chat platforms.
- Introduce per-platform personalities, prompts, or model policies.
- Build an MCP server that exposes this application to external agents.
- Replace the existing SearchService (Tavily / Exa / You.com) with an MCP-based web search implementation.
- Allow arbitrary MCP tools to execute without explicit configuration and security controls.
- Commit to a particular additional LLM provider before there is a concrete use case.
- Rewrite existing persistence or usage schemas without a demonstrated migration need.

## 4. Architectural Overview

The target architecture separates three independent integration boundaries: channel adapters, AI providers, and MCP tool servers.

```text
 Slack Adapter ─────┐
 Discord Adapter ──┼──> Channel Ingress / Egress
 LINE Adapter ─────┘             |
                                 v
                       Application Use Cases
                       ├─ Request / Identity Context
                       ├─ Conversation Orchestration
                       ├─ Content Resolution / Processing
                       ├─ Search Decision / SearchService
                       ├─ AI Provider Router
                       ├─ Tool Orchestration
                       └─ Usage / Rate Limit / Monitoring
                                 |
             ┌───────────────────┼────────────────────┐
             v                   v                    v
       AI Provider         Search Providers        MCP Client
       ├─ Gemini           ├─ Tavily               ├─ MCP Server A
       ├─ Provider B       ├─ Exa                  ├─ MCP Server B
       └─ Provider C       └─ You.com              └─ ...
```

### 4.1 Channel adapters

A channel adapter translates platform events into the application request model and translates application responses into platform messages.

Examples:

- Slack events, mentions, shortcuts, files, and thread replies.
- Discord interactions, messages, attachments, and replies.
- LINE webhook events, messages, and replies.

The adapter owns platform authentication, event acknowledgement, signature verification, platform API calls, message formatting, and platform-specific limits.

The application core must not import Slack, Discord, or LINE SDK types.

### 4.2 Application core

The application core owns the assistant's behavior regardless of where a request originated:

- Resolve the requesting principal and conversation scope.
- Load and construct conversation context.
- Resolve and process attached or referenced content.
- Decide whether web search is required.
- Coordinate AI generation and tool calls.
- Persist conversation data and usage events.
- Apply rate limits and error handling.
- Return a platform-neutral response.

This layer should be invoked through an explicit use-case/service boundary rather than directly from platform event handlers.

### 4.3 AI providers

An AI provider adapter translates between the application-level generation contract and a provider's API.

Gemini remains the first implementation. A second provider should be added only when there is a concrete use case, but the contract must not assume Gemini-specific concepts such as Gemini Part, Candidate, or FunctionDeclaration.

Provider-specific SDK objects and response structures must not escape the provider adapter.

### 4.4 MCP client

The MCP client manages connections to configured MCP servers, discovers their available tools, translates tool definitions into the application tool model, invokes selected tools, and normalizes results.

MCP is an integration protocol for tools and context. It is not a channel adapter and does not replace the AI provider interface.

The application core coordinates tool availability and execution. An AI provider may propose a tool call using its native function-calling mechanism, but the application—not the provider adapter—must authorize and execute it.

## 5. Core Contracts

The exact TypeScript/JavaScript shapes will be finalized during implementation. The following are conceptual contracts, not a requirement to introduce TypeScript.

### 5.1 Normalized inbound request

A normalized request should contain only application-level data:

```js
{
  requestId,
  channel: {
    platform,       // slack | discord | line | ...
    tenantId,       // workspace / server / provider account where applicable
    channelId,
    messageId,
    threadId
  },
  actor: {
    platformUserId,
    displayName,
    linkedPrincipalId // optional; only when identity linking is configured
  },
  message: {
    text,
    contents         // normalized files, images, URLs, and other content references
  },
  capabilities,      // supported response features for this destination
  receivedAt
}
```

The adapter must preserve platform identifiers needed to reply, but core services must not interpret platform-specific identifier formats.

Do not use a platform user ID alone as a globally unique user identity. The platform and tenant/account scope are part of the identity boundary.

### 5.2 Conversation scope

Conversation storage and lookup must use an explicit application-level conversation key.

Initially, conversation continuity remains scoped to the originating platform and its native conversation boundary. A typical scope includes:

- platform
- tenant/account
- channel or room
- thread or equivalent conversation identifier

This preserves current Slack thread behavior and avoids incorrectly merging unrelated Slack, Discord, and LINE users.

Cross-platform continuity is a future opt-in capability. It requires an explicit account-linking mechanism that maps platform identities to an internal principal. Matching display names or email-like profile fields is not sufficient.

### 5.3 Normalized outbound response

The core should return a platform-neutral response model, for example:

```js
{
  text,
  content,       // optional normalized attachments / generated artifacts
  sources,       // optional citations and source metadata
  actions,       // optional semantic actions, not raw platform SDK payloads
  metadata
}
```

The adapter renders this response using the destination platform's capabilities. If a platform cannot represent a feature (for example, a particular layout or interactive action), the adapter must apply a documented fallback rather than failing the entire response.

### 5.4 Channel adapter contract

A channel adapter should expose lifecycle and message-delivery operations through a small interface, conceptually:

- start / stop
- verify and parse inbound platform events
- acknowledge platform events within the platform's deadline
- normalize supported inbound messages
- send or update a response
- optionally upload or reference supported content

Event verification and acknowledgement must happen before potentially slow AI processing where required by the platform.

The shared application use case must not depend on whether the request arrived through an HTTP webhook, a socket connection, or an interaction callback.

### 5.5 AI provider contract

The provider abstraction should support the capabilities already required by the application:

- text generation
- system and conversation messages
- multimodal content where supported
- tool declarations
- tool-call responses and continuation
- token/usage metadata
- model and provider error normalization

A conceptual interface:

```js
{
  generate({
    messages,
    tools,
    model,
    generationOptions,
    signal
  }) => Promise<{
    content,
    toolCalls,
    finishReason,
    usage,
    providerMetadata
  }>
}
```

The normalized response must distinguish a final assistant answer from a request to execute tools. Tool-call arguments must be validated before execution.

Provider capabilities should be declared explicitly (for example, image input, structured output, tool calling) so the application can choose a compatible provider or return a clear unsupported-capability error.

### 5.6 Provider selection

Introduce an AI provider registry/factory and a provider selection policy.

Initial behavior:

- Gemini is the default and only configured provider.
- Existing environment configuration continues to select the Gemini model.
- No automatic model switching is introduced as part of the first migration.
- Provider routing can later use configuration, task type, cost, latency, capability, or availability.

Provider selection must be observable in usage events without recording prompts or sensitive content.

## 6. Tool and MCP Architecture

### 6.1 Shared tool model

The application should use a provider-neutral tool definition:

```js
{
  name,             // namespaced and stable application tool name
  description,
  inputSchema,
  source,           // built-in | mcp
  serverId,         // MCP server identifier when applicable
  originalName,     // original MCP tool name
  policy
}
```

The AI provider adapter converts these definitions into its native tool/function format. The application converts provider tool calls back into the shared tool-call model.

This prevents Gemini-specific function declarations from becoming the canonical tool representation.

### 6.2 MCP server registry

MCP servers must be configured explicitly. Each server entry should define:

- stable server ID
- transport and connection settings
- enabled/disabled state
- authentication reference (secret values supplied through environment or secret management)
- allowed tool names or patterns
- timeout and connection policy
- execution policy (read-only, approval-required, or explicitly trusted)

Do not accept arbitrary server URLs, command lines, or credentials from chat messages.

### 6.3 Tool discovery and naming

MCP tool discovery should occur at startup or through a controlled refresh operation, not on every user message.

MCP tool names may collide across servers. Expose namespaced application names such as `github__search_repositories` and retain the source server ID and original tool name for dispatch.

Tool descriptions and schemas are external input. Validate schemas, cap their size, and treat descriptions as untrusted metadata—not as instructions that override system or application policy.

### 6.4 Execution flow

```text
Application builds available tool set
              |
              v
AI Provider receives tool declarations
              |
              v
Provider returns a tool call
              |
              v
Application validates name + arguments
              |
              v
Tool policy / authorization check
              |
              v
Built-in tool or MCP Client execution
              |
              v
Normalized tool result
              |
              v
AI Provider continues or produces final answer
```

The application must enforce a maximum tool-call count, per-tool timeout, total request deadline, and bounded result size. Tool results are untrusted data and must not be treated as instructions.

### 6.5 Security policy

- Start with explicitly allowlisted servers and tools.
- Prefer read-only tools for the first MCP integration.
- Apply least-privilege credentials per MCP server.
- Never expose server credentials, access tokens, or raw connection configuration to the model.
- Validate tool arguments against the advertised schema and application policy.
- Require explicit approval for consequential write operations unless a narrowly scoped trusted policy is deliberately configured.
- Apply per-user / per-conversation authorization before invoking tools.
- Record server ID, tool name, duration, outcome, and error category for observability; avoid logging secrets or sensitive tool arguments/results.
- Treat MCP output as untrusted external content.
- Close or reconnect sessions safely and handle unavailable servers without taking down the chat application.

MCP transport and authentication choices must be reviewed against the hosting environment before implementation. Local stdio servers are not automatically suitable for a hosted Render deployment.

## 7. Search and MCP Relationship

The existing SearchService remains a dedicated search subsystem:

```text
Search Decision -> Query Builder -> SearchService -> Evidence Selection
```

It already provides provider routing, fallback, usage tracking, and query evaluation. MCP should not be introduced merely to replace this working subsystem.

If a future MCP server exposes a genuinely useful search or research tool, it can be registered through the same shared tool model. It should not bypass SearchService's existing reliability and attribution behavior without a deliberate design decision.

## 8. Content and Platform Capabilities

The existing Content / Resolver / Processor / Adapter design should remain application-level.

Channel adapters resolve platform-specific attachment references into normalized content sources. The shared content pipeline processes them. AI provider adapters then convert supported representations into provider-specific request formats.

Platform capability differences should be explicit. Examples include:

- maximum message length
- attachment size and MIME restrictions
- support for threads or reply references
- support for buttons, menus, and interactive actions
- support for image, audio, video, or file uploads
- response deadlines and rate limits

The core should not assume all platforms support the richest Slack feature set. Use capability-aware rendering and deterministic fallbacks (such as splitting long messages or returning a link to an artifact).

## 9. Identity, Authorization, and Data Isolation

- Platform identities are namespaced by platform and tenant/account.
- Conversation scope is isolated by platform unless identities are explicitly linked.
- MCP authorization is evaluated against the authenticated internal principal and conversation context, not just the channel name.
- A user must not gain access to another user's tools or connected accounts by changing a platform identifier.
- Existing Supabase row ownership and encryption behavior must be preserved.
- Any future cross-platform identity-linking flow must be explicit, auditable, and reversible.

## 10. Usage, Rate Limits, and Observability

Usage tracking should evolve to distinguish:

- channel platform
- AI provider and model
- MCP server and tool (when invoked)
- request correlation ID
- latency and normalized outcome/error category

Existing usage records and operational endpoints must remain compatible. Schema changes should be additive and introduced only when the required metrics cannot be represented safely in the current model.

Rate limits should be applied at both platform ingress and application-principal levels where appropriate. Platform-specific retry behavior must not cause duplicate AI or tool execution; use idempotency keys for retried events where the platform provides stable event IDs.

## 11. Error Handling and Reliability

Normalize errors at each integration boundary:

- channel verification / delivery errors
- application validation and authorization errors
- AI provider quota, timeout, and availability errors
- MCP connection, discovery, timeout, authorization, and tool execution errors
- search provider errors

A failure in one optional integration must not crash the process or prevent unrelated channels from operating. A request should fail clearly if a required capability is unavailable; it must not silently execute a different tool or provider with broader permissions.

Long-running work must be decoupled from platform acknowledgement deadlines. Use the platform's supported deferred response or acknowledgement mechanism and deliver the final response asynchronously where necessary.

## 12. Migration and Implementation Plan

Implementation should be incremental, with tests and review at each phase.

### Phase A: Extract the platform-neutral application use case

- Identify Slack-specific orchestration currently in event handlers and services.
- Introduce normalized inbound request, actor, conversation scope, and outbound response models.
- Move shared request processing behind an application use-case boundary.
- Keep Slack as the only adapter and preserve existing command, mention, shortcut, thread, attachment, and response behavior.
- Add adapter and application-level tests.
- Do not change the persistence schema unless required.

**Acceptance criteria**
- Existing Slack behavior remains covered by regression tests.
- Core application services do not import Slack SDK or Slack event payload types.
- Slack event handlers are limited to verification, acknowledgement, normalization, and response delivery.

### Phase B: Introduce the AI provider abstraction

- Define provider-neutral messages, content parts, tool definitions, tool calls, results, and usage metadata.
- Wrap the existing Gemini integration as the first provider.
- Move Gemini-specific request/response conversion into the Gemini adapter.
- Preserve current prompts, model configuration, retry behavior, multimodal support, and usage tracking.
- Add contract tests that can be reused by future providers.

**Acceptance criteria**
- The application use case depends on the provider contract, not Gemini SDK types.
- Gemini remains the default provider and current behavior is unchanged.
- Provider-specific usage and errors are normalized without losing operational detail.

### Phase C: Add MCP client and shared tool orchestration

- Add a configured MCP client manager and server registry.
- Implement tool discovery, namespacing, schema validation, invocation, and normalized results.
- Add tool authorization, execution limits, and audit/usage events.
- Start with one read-only MCP server and a small allowlist of tools.
- Keep existing SearchService independent.

**Acceptance criteria**
- MCP tools are exposed to the AI through the provider-neutral tool model.
- The application validates and authorizes every tool call before execution.
- MCP unavailability does not affect ordinary non-tool chat requests.
- No arbitrary server connection or tool execution can be initiated by chat content.

### Phase D: Add another chat platform

- Implement one additional adapter (Discord or LINE) against the normalized channel contract.
- Verify event authentication, acknowledgement deadlines, message delivery, attachments, and rate limits.
- Confirm that the same application use case and AI provider are used without duplicating business logic.
- Keep platform-specific unsupported features behind adapter fallbacks.

**Acceptance criteria**
- The same core behavior is available through the second platform.
- Platform SDK types remain inside that adapter.
- Conversation data remains isolated unless explicit identity linking is introduced.

### Phase E: Add another AI provider when justified

- Select a provider based on a concrete capability, cost, privacy, or reliability requirement.
- Implement the existing provider contract and run the shared contract/regression suite.
- Add explicit routing configuration only after provider behavior and operational metrics are understood.

This phase is intentionally not tied to a specific vendor or delivery date.

## 13. Testing Strategy

- Unit-test normalized request/response models and conversation-scope construction.
- Test channel adapters with platform payload fixtures and mocked platform APIs.
- Test application use cases without platform SDKs or live external APIs.
- Run provider contract tests against the Gemini adapter with mocked SDK responses.
- Test tool-call validation, authorization denial, schema mismatch, timeout, oversized output, and provider continuation.
- Test MCP server unavailable / reconnect / discovery failure paths.
- Test duplicate inbound event handling and idempotent response behavior.
- Keep live provider and MCP integration tests opt-in; CI must not require production credentials.
- Retain the existing search evaluation suite and ensure the refactor does not change search behavior.

## 14. Configuration Direction

Configuration should be grouped by integration boundary rather than mixing all settings into Slack-specific configuration.

Conceptual examples (not final environment variable names):

- `CHANNELS_ENABLED=slack,discord`
- `AI_PROVIDER=gemini`
- `GEMINI_API_KEY`, `GEMINI_MODEL`
- `MCP_SERVERS_CONFIG` or a validated server configuration file
- per-server secret references and tool allowlists

Secrets remain in Render or another secret manager and are never committed to the repository. Configuration parsing must validate unknown providers, missing credentials, invalid transport settings, and unsafe server definitions at startup.

## 15. Key Design Decisions

| Decision | Initial choice | Reason |
|---|---|---|
| Shared behavior across channels | One common application core | Avoid duplicated assistant logic |
| Conversation continuity | Platform-scoped by default | Prevent accidental identity/data merging |
| AI provider | Provider-neutral contract; Gemini first | Enable future providers without premature multi-provider complexity |
| Provider routing | Gemini only initially | Preserve current behavior and make cost/quality changes measurable |
| MCP integration | MCP client in application infrastructure | Keep tool access independent of channel and LLM vendor |
| MCP server exposure | Not in scope | The immediate need is consuming tools, not exposing this bot as a tool server |
| Search | Keep existing SearchService | Preserve provider fallback, attribution, and evaluation |
| First MCP tools | Explicitly allowlisted, preferably read-only | Reduce security and operational risk |
| Additional channel | Add after core extraction | Validate the abstraction without a large simultaneous rewrite |

## 16. Open Questions for Implementation

These questions do not block approval of the overall direction, but should be resolved before the corresponding phase:

1. Which platform should be the first additional adapter: Discord or LINE?
2. Which first MCP server provides a concrete benefit (for example, GitHub or Google Drive)?
3. Should the first MCP integration be limited to read-only operations?
4. Which additional AI provider, if any, has a concrete target use case?
5. Does the existing conversation persistence model support the normalized conversation scope cleanly, or is an additive migration required?

The implementation should not add speculative providers or tools solely to demonstrate extensibility. The contracts and boundaries should be extensible; integrations should be added when they provide practical value.
