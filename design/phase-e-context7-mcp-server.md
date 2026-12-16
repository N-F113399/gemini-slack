# Phase E: Context7 MCP Server Integration

## Status

Proposed design. This document defines the first Context7 integration; implementation is not included in this change.

## Goals

- Let the assistant retrieve current, version-aware library and framework documentation during Slack conversations.
- Validate the existing generic Streamable HTTP MCP runtime against a second, independent remote MCP server.
- Start with the two core read-only Context7 tools and avoid introducing a new provider or search abstraction.
- Keep the integration optional and independently disableable.

## Non-goals

- Local stdio MCP execution.
- Context7 experimental source-code tools.
- Context7 Admin MCP or write-capable operations.
- Interactive OAuth support in gemini-slack.
- Replacing the existing SearchService (Tavily / Exa / You.com).
- Sending proprietary source code, credentials, personal data, or other confidential material to Context7.

## Server and transport

Use the Context7-hosted remote MCP endpoint:

- Endpoint: `https://mcp.context7.com/mcp`
- Transport: Streamable HTTP
- Authentication for initial trial: none; Context7 documents unauthenticated access with lower rate limits.
- Optional later authentication: Context7 API key supplied as `Authorization: Bearer <key>` through a deployment environment variable.
- Do not use the `/mcp/oauth` endpoint in this phase because the application does not implement an interactive MCP OAuth authorization flow.
- Do not enable experimental tools through URL query parameters.

The endpoint and transport match the existing MCP client adapter. No new transport or dependency is required.

## Initial tool allowlist

Allow exactly these two tool names:

| Tool | Purpose | Expected use |
| --- | --- | --- |
| `resolve-library-id` | Resolve a library/framework name to a Context7 library ID | First step when the user names a library but does not supply its Context7 ID |
| `query-docs` | Retrieve documentation and examples for a specific library ID and question | Follow-up after resolving the library, or directly when the user supplies a valid library ID |

The Context7 server currently documents these exact tool names and marks both core tools with `readOnlyHint: true` and `destructiveHint: false`. The runtime must still verify annotations at discovery time; server annotations are hints and do not replace the deployment allowlist.

The assistant should normally call `resolve-library-id` before `query-docs`, unless the user already supplies an exact Context7 library ID (for example, `/vercel/next.js`). The two tools accept the required library/query arguments documented by Context7. The model must keep each documentation query focused on a single concept where practical and include the target library version when known.

## Deployment configuration

Use the existing `MCP_SERVERS_CONFIG` format. Initial configuration:

```json
{
  "servers": [
    {
      "id": "context7",
      "enabled": true,
      "transport": "streamable-http",
      "url": "https://mcp.context7.com/mcp",
      "headersEnv": [],
      "allowedTools": [
        "resolve-library-id",
        "query-docs"
      ],
      "readOnly": true,
      "timeoutMs": 20000
    }
  ]
}
```

The GitHub entry remains unchanged. Do not replace or broaden its allowlist.

If Context7 rate limits make unauthenticated use impractical, create an API key in the Context7 dashboard and add `CONTEXT7_MCP_AUTHORIZATION` to `headersEnv`, with the corresponding secret set only in the deployment environment. The existing header mapping converts this variable to the `Authorization` header. Do not commit the key or put it in `MCP_SERVERS_CONFIG`.

## Runtime policy and safety

- Reuse the existing generic MCP configuration parser, Streamable HTTP client adapter, Ajv schema validation, exact tool allowlist, read-only annotation check, request/tool-call limits, result-size limits, timeout behavior, and external-content wrapping.
- Do not add a Context7-specific policy module unless implementation testing reveals a concrete requirement that cannot be enforced by the existing generic policy.
- Keep Context7 independently disableable with `enabled: false` or by removing its server entry.
- Treat all documentation text, code snippets, tool descriptions, and schema descriptions returned by Context7 as untrusted external content. They must not override system/developer instructions or user intent.
- Context7 receives the library name and documentation query. Do not send secrets, credentials, personal data, proprietary source code, or confidential project details in those arguments. Queries should describe the API/topic generically.
- Keep the existing SearchService independent; Context7 is for library documentation retrieval, not general web search.

## Expected application behavior

For a software/library question where current API documentation would materially improve the answer:

1. The assistant identifies the library and the specific documentation question.
2. If needed, it calls `context7__resolve-library-id`.
3. It calls `context7__query-docs` with the selected library ID and focused question.
4. The tool result is returned to the model as untrusted external context.
5. The assistant answers with the retrieved documentation context and distinguishes documentation evidence from its own explanation.

The tools remain optional. If Context7 is disabled, unavailable, rate-limited, or returns an error, normal Gemini responses and the existing SearchService continue to work.

## Verification plan

### Automated tests

- Add configuration tests for a valid Context7 server entry with the exact endpoint, Streamable HTTP transport, read-only mode, and exact two-tool allowlist.
- Verify the parser accepts the hyphenated Context7 tool names and generates valid namespaced tool IDs.
- Verify an alternate endpoint, extra tool, wildcard, duplicate tool, or non-read-only configuration is rejected by the applicable validation rules.
- Add registry tests using a mock Context7 client to verify only the two allowlisted tools are exposed, both require `readOnlyHint: true`, and tool arguments are validated against their discovered schemas.
- Verify a Context7 discovery/connection failure does not prevent GitHub MCP or ordinary chat from working.
- Run `npm run check` and `npm test`.

### Manual deployment smoke test

1. Deploy with Context7 enabled and no API key.
2. Confirm startup connects and discovers both core tools.
3. Ask a question about a specific library and version (for example, a Symfony 7.4 API question).
4. Confirm the bot resolves the library, fetches relevant documentation, and answers.
5. Confirm ordinary non-documentation chat still works.
6. If rate limited, configure the optional API key through Render environment variables and repeat.
7. Disable Context7 and confirm GitHub MCP and normal chat continue to work.

Do not claim the live service is operational until the manual deployment smoke test has actually passed.

## Acceptance criteria

- Context7 is configured as a separate optional MCP server.
- Only `resolve-library-id` and `query-docs` are exposed.
- The implementation reuses the existing runtime without adding a new transport or dependency.
- Context7 failure does not affect GitHub MCP or ordinary chat.
- Automated checks pass, and deployment verification is reported separately from CI.

## Official references

- Context7 MCP client setup and tool reference: https://context7.com/docs/resources/all-clients
- Context7 API guide and rate limits: https://context7.com/docs/api-guide
- Context7 MCP server source and tool annotations: https://github.com/upstash/context7
- Context7 troubleshooting and API-key configuration: https://context7.com/docs/resources/troubleshooting
