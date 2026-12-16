# Phase C Design: MCP Client and Shared Tool Runtime

## 1. Goal

Add a controlled MCP client integration so the application can expose explicitly configured MCP tools to the currently selected AI provider, execute validated tool calls, and return normalized results for the provider to continue generation.

This phase implements the MCP client side only. It does not expose this application as an MCP server, add another chat platform, or add another AI provider.

## 2. Scope

### In scope

- Explicit server configuration loaded from environment-backed configuration.
- Hosted-runtime-compatible MCP transport using Streamable HTTP.
- MCP client lifecycle, initialization, tool discovery, and bounded reconnection.
- Namespaced provider-neutral tool definitions.
- Tool allowlists and read-only-by-default policy.
- Validation of tool names, arguments, result size, timeouts, and tool-call count.
- Provider-neutral tool-call execution loop and continuation.
- Audit/usage events that avoid logging credentials or raw arguments/results.
- Unit tests with mocked MCP clients and provider implementations.

### Out of scope

- MCP stdio processes or arbitrary command execution.
- User-provided MCP server URLs, headers, credentials, or transport configuration.
- Dynamic server installation or tool permission changes from chat.
- Consequential write operations and approval UI.
- Replacing or routing the existing SearchService through MCP.
- Selecting a production MCP vendor/server before a concrete use case is chosen.

## 3. Runtime architecture

```text
Application use case
       |
       v
Tool orchestration loop
       |                       AI provider
       |<--- tool declarations ---|
       |--- messages + tools ---->|
       |
       v
Validate provider tool call
       |
       v
Resolve namespaced tool in registry
       |
       v
Authorization + schema + limits
       |
       v
MCP client manager
       |
       v
Configured MCP server (Streamable HTTP)
       |
       v
Normalize and bound tool result
       |
       +---- tool result message ----> AI provider continuation
```

The application remains responsible for policy enforcement. The model's tool call is an untrusted request, not authorization.

## 4. Configuration

Use a single validated JSON configuration value (for example, `MCP_SERVERS_CONFIG`) plus secret references resolved from environment variables. The exact schema is:

```json
{
  "servers": [
    {
      "id": "github",
      "enabled": false,
      "transport": "streamable-http",
      "url": "https://mcp.example.invalid/mcp",
      "headersEnv": ["GITHUB_MCP_AUTHORIZATION"],
      "allowedTools": ["get_issue", "list_issues"],
      "readOnly": true,
      "timeoutMs": 10000
    }
  ]
}
```

Rules:

- Configuration is deployment-owned and validated at startup.
- Only HTTPS URLs are accepted in production; localhost may be allowed only in test mode.
- Reject URL credentials, fragments, unsupported transports, duplicate server IDs, invalid environment-variable names, and unknown fields.
- Resolve header values from named environment variables. Never include resolved values in logs, errors, model messages, or tool metadata.
- Do not accept arbitrary URLs or configuration from a chat message.
- An empty or absent configuration means MCP is disabled and ordinary chat remains unaffected.

The example hostname is illustrative and must not be used as a real server.

## 5. Client manager and discovery

- Use the official TypeScript MCP SDK behind an application-owned adapter so SDK-specific types do not leak into application services.
- Support Streamable HTTP only for the hosted deployment. Do not spawn local processes.
- Initialize configured, enabled clients during controlled application startup; discovery failure marks only that server unavailable.
- Discover tools once per connection and refresh only through a controlled reconnect/reload path, not on every message.
- Validate discovered tool names, descriptions, and JSON Schemas; cap schema and description sizes.
- Expose namespaced names as `<serverId>__<toolName>`. Preserve original server and tool identifiers for dispatch.
- Detect duplicate namespaced names and fail discovery for the affected server rather than silently overwriting tools.
- Apply connection, request, and shutdown timeouts. Reconnect with bounded backoff; never block normal chat startup indefinitely.

## 6. Tool policy and validation

Initial policy is read-only and deny-by-default:

- A tool is available only when its server is enabled and its exact original name is in `allowedTools`.
- No wildcard allowlists in the first implementation.
- All tools are treated as read-only only as an administrative assertion; the model does not get to choose or change policy.
- The application checks the provider-returned namespaced tool name against the current registry.
- Validate arguments against the discovered input schema immediately before invocation. Reject malformed JSON, non-object arguments, unknown properties when the schema disallows them, and schema violations.
- Enforce maximum tool calls per user request, per-tool timeout, overall request deadline, and bounded serialized result size.
- Do not execute unknown, disabled, unavailable, or unauthorized tools.
- Never retry a tool invocation automatically after an ambiguous timeout; the remote server may have completed it.
- Tool results are untrusted external content and must be wrapped before being returned to the model.

Write-capable tools remain unavailable until a separate approval and authorization design is reviewed.

## 7. Provider-neutral orchestration

Add an application service that:

1. Obtains the configured provider and the currently available, policy-approved tool definitions.
2. Calls `provider.generate({ messages, tools, signal })`.
3. Returns immediately when there are no tool calls and the provider has produced a final answer.
4. For each tool call, validates the call and executes it through the registry/manager.
5. Appends assistant tool-call and tool-result messages using the existing neutral message-part contract.
6. Calls the provider again with the updated conversation.
7. Stops at the configured tool-call limit or overall deadline and returns a normalized, user-safe error.

The orchestration layer must not import Gemini-specific types or MCP SDK types. The Gemini adapter remains responsible for converting neutral tool declarations and messages to Gemini function-calling format.

If MCP is disabled or all configured servers are unavailable, call the provider without MCP tools. Normal non-tool chat must continue to work.

## 8. Error handling and observability

Normalize and categorize:

- configuration errors
- connection/initialization errors
- discovery/schema errors
- authorization and argument validation failures
- invocation timeouts and remote tool errors
- oversized or malformed results
- tool-call limit and request deadline exhaustion

Record server ID, namespaced tool name, duration, outcome, and normalized error category. Do not record credentials, raw authorization headers, full arguments, or full tool results. User-facing messages should not expose connection strings or secret names.

A single server failure must not prevent other servers or ordinary chat from operating.

## 9. Testing

Unit and integration tests with fake MCP client/session implementations should cover:

- configuration parsing and rejection of unsafe/invalid configuration
- disabled and unavailable servers
- tool discovery, namespacing, collisions, and allowlists
- schema validation and malformed arguments
- unknown tool calls and authorization denial
- invocation success, remote errors, timeout, oversized results
- bounded tool-call loop and overall deadline
- neutral assistant tool-call/tool-result message construction
- provider continuation and final response
- MCP disabled/unavailable fallback to normal generation
- no credentials or sensitive tool data in logs

CI must not require a real MCP server or production credentials. A live smoke test can be added later after a concrete server is selected.

## 10. Implementation sequence

1. Add validated MCP configuration and policy models.
2. Add the SDK-backed Streamable HTTP client adapter and manager.
3. Add discovery registry and provider-neutral tool catalog.
4. Add schema validation and bounded invocation.
5. Add provider-neutral tool orchestration and integrate it into the shared application use case.
6. Add tests, operational documentation, and deployment configuration guidance.

## 11. Decisions deferred

- First production MCP server and use case (GitHub, Google Drive, or another service).
- Exact tool allowlist for that server.
- Authentication mechanism and secret names for the selected server.
- Whether any write operation is needed; if so, it requires a separate approval design.
