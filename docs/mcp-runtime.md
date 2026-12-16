# MCP Runtime Configuration

MCP is disabled unless `MCP_SERVERS_CONFIG` is explicitly configured. The application connects only to deployment-owned Streamable HTTP endpoints; chat messages cannot add servers, headers, credentials, or permissions.

## Dependencies and runtime

The MCP client uses the official TypeScript SDK v2 stable client package (`@modelcontextprotocol/client`), which supports Node.js 20 and the 2026-07-28 MCP specification. Protocol version negotiation uses `auto` so modern servers are supported while legacy-compatible servers can fall back. The SDK's Streamable HTTP transport is used; stdio and legacy SSE are not enabled. Ajv validates discovered JSON Schema input definitions.

## Configuration

Set `MCP_SERVERS_CONFIG` to a JSON object:

```json
{
  "servers": [
    {
      "id": "example",
      "enabled": false,
      "transport": "streamable-http",
      "url": "https://mcp.example.invalid/mcp",
      "headersEnv": ["EXAMPLE_MCP_AUTHORIZATION"],
      "allowedTools": ["get_issue", "list_issues"],
      "readOnly": true,
      "timeoutMs": 10000
    }
  ]
}
```

The hostname above is illustrative and must be replaced with a trusted MCP endpoint. Keep `enabled` false until the endpoint, authentication method, and exact read-only tool allowlist have been reviewed.

For each entry in `headersEnv`, set the named environment variable in the deployment environment. Names must use `<SERVER_ID>_MCP_<HEADER_NAME>`; the server ID is uppercased and hyphens become underscores, while underscores in the header suffix become hyphens. For example, `EXAMPLE_MCP_AUTHORIZATION` supplies `Authorization`, and `EXAMPLE_MCP_X_API_KEY` supplies `X-API-KEY`. Secret values are never included in model-visible metadata or application logs.

## Validation and limits

- Up to 10 server definitions and 50 exact allowlisted tool names per server.
- Server IDs use lowercase letters, digits, and hyphens; tool names use exact names (no wildcard matching).
- Production endpoints must use HTTPS. HTTP is accepted only for localhost in test mode. HTTP redirects are rejected to prevent credentials or MCP traffic from being forwarded to another origin.
- URLs containing credentials or fragments, unknown config fields, duplicate IDs/tools, unsupported transports, and non-read-only declarations are rejected.
- Per-server request timeout is 1–30 seconds. Connection startup uses at most three attempts with bounded backoff.
- Discovered tool schemas are capped at 32 KiB; tool arguments at 16 KiB; serialized results at 32 KiB. The Gemini adapter projects JSON Schema onto Gemini's supported function-schema subset; the full original schema remains authoritative for server-side Ajv argument validation.
- Tool calls are limited to five per user request and four provider rounds; the overall orchestration deadline is 45 seconds.
- Only allowlisted tools explicitly annotated with `readOnlyHint: true` and without `destructiveHint: true` are exposed. This annotation is still a server-provided hint, so the deployment allowlist and server trust review remain authoritative.
- Tool descriptions, schema metadata, and returned text are marked as untrusted external content. Image and unsupported content blocks are omitted.
- A timed-out invocation closes that MCP session and marks the server unavailable. The application does not retry an invocation because the remote server may already have completed it.
- MCP initialization runs after the HTTP server starts. Invalid per-server configuration, connection, or discovery failures disable only that server; malformed top-level JSON disables MCP configuration as a whole. A failed or unavailable MCP server does not block ordinary chat or other configured servers.

## Operational notes

No production MCP server or allowlist is enabled by default. Select a concrete use case and review its permissions before enabling a server. Write-capable tools remain out of scope; the `readOnly: true` setting is an administrative assertion and does not independently prove the remote tool's behavior.

The existing SearchService remains separate and continues to handle web search.


## GitHub remote MCP server

The first reviewed server profile is documented in [GitHub MCP Server Setup](./github-mcp-server.md). It uses the GitHub-hosted read-only endpoint, a repository-scoped fine-grained PAT, and an exact four-tool allowlist. The application validates the GitHub endpoint and header/allowlist consistency before connecting. Keep the server disabled until deployment secrets and repository scope have been reviewed.

The GitHub profile is intentionally stricter than the generic MCP configuration: it rejects alternate hosts, write-capable tool names, missing Bearer authentication, and any `X-MCP-Tools` value that differs from the application allowlist.


## Context7 remote MCP server

The Context7 profile is documented in [Context7 MCP Server Setup](./context7-mcp-server.md). It uses the official hosted endpoint, Streamable HTTP, and exactly two core tools: `resolve-library-id` and `query-docs`. Authentication is optional; when configured, only a Bearer `Authorization` header is accepted.

The application validates the exact Context7 endpoint and ordered two-tool allowlist. Context7 remains an independent optional server and does not replace SearchService or change the GitHub server configuration. Treat retrieved documentation and code examples as untrusted external content. Do not include credentials, personal data, proprietary source code, or confidential project details in Context7 queries.
