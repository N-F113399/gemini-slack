# Phase D Design: GitHub MCP Server Integration

## 1. Goal

Connect the official GitHub MCP Server to the existing provider-neutral MCP runtime so the Slack bot can retrieve GitHub repository, issue, and pull request context through Gemini tool calling.

This is the first production-oriented MCP server integration. It validates the generic Phase C client against a real hosted MCP service without adding GitHub-specific behavior to the application core.

## 2. Selected server and transport

Use GitHub's official hosted remote MCP server:

- Endpoint: `https://api.githubcopilot.com/mcp/readonly`
- Transport: Streamable HTTP
- Server ID in this application: `github`
- Authentication: GitHub Personal Access Token (PAT), sent as `Authorization: Bearer <token>`
- Server-side read-only mode: enforced by the `/readonly` endpoint path
- Tool selection: exact remote tool list, not broad default toolsets

The hosted service is preferred over running a local Docker/stdio process because Phase C intentionally supports Streamable HTTP only and the bot is deployed as a hosted Node.js application. Do not introduce subprocess management or a local GitHub MCP server runtime.

Official references:
- https://github.com/github/github-mcp-server
- https://github.com/github/github-mcp-server/blob/main/docs/server-configuration.md
- https://docs.github.com/en/copilot/how-tos/copilot-in-your-ide/customize-copilot/extend-copilot-with-tools-and-context/set-up-the-github-mcp-server

## 3. Initial capability allowlist

Expose only the following read-oriented tools in the first iteration:

| Tool | Purpose |
| --- | --- |
| `get_file_contents` | Read repository files and directory contents |
| `issue_read` | Read one issue and its available metadata |
| `search_issues` | Search issues using GitHub search qualifiers |
| `pull_request_read` | Read pull request details and related read-only information |

The final allowlist must be checked against the live `tools/list` response from the official server before enabling the connection. If a tool is renamed, missing, or does not advertise `readOnlyHint: true`, it must not be enabled until reviewed.

Do not expose broad toolsets to the model. In particular, do not enable repository mutation, issue writes/comments, pull request creation/review/merge, Actions triggers, releases, governance, Discussions writes, Copilot assignment, or other write-capable operations.

## 4. Application configuration

Use the existing deployment-owned `MCP_SERVERS_CONFIG` and secret environment-variable resolution. Do not add GitHub-specific runtime code or hard-code credentials.

Illustrative configuration (the token value is never placed in JSON):

```json
{
  "servers": [
    {
      "id": "github",
      "enabled": false,
      "transport": "streamable-http",
      "url": "https://api.githubcopilot.com/mcp/readonly",
      "headersEnv": [
        "GITHUB_MCP_AUTHORIZATION",
        "GITHUB_MCP_X_MCP_TOOLS"
      ],
      "allowedTools": [
        "get_file_contents",
        "issue_read",
        "search_issues",
        "pull_request_read"
      ],
      "readOnly": true,
      "timeoutMs": 15000
    }
  ]
}
```

Environment variables:

- `GITHUB_MCP_AUTHORIZATION`: `Bearer <fine-grained PAT>`
- `GITHUB_MCP_X_MCP_TOOLS`: `get_file_contents,issue_read,search_issues,pull_request_read`

The existing Phase C header-name mapping converts these environment variable suffixes to HTTP header names. Secret values must remain in the deployment secret store and must never be committed, logged, included in diagnostics, or sent to Gemini.

The server remains `enabled: false` in the repository example. Operators explicitly enable it only after setting a token and verifying its permissions.

## 5. Credential and repository access policy

Use a fine-grained PAT scoped to the smallest practical set of repositories. For the initial setup:

- Select only the repositories that the bot needs to read.
- Grant repository metadata read access as required by GitHub.
- Grant `Contents: read` for file retrieval.
- Grant `Issues: read` for issue retrieval and search.
- Grant `Pull requests: read` for pull request retrieval.
- Do not grant write permissions.
- Do not use a classic PAT with broad `repo` access unless fine-grained access is not available and the exception is explicitly reviewed.

The token's GitHub permissions are the outer authorization boundary. The server's `/readonly` mode and the application's exact tool allowlist are additional independent restrictions; neither replaces least-privilege token permissions.

If organization policy or SSO authorization is required, complete that authorization before enabling the server. Never ask the user to paste a PAT into Slack or a chat message.

## 6. Security model

Enforce all of the following:

1. GitHub MCP server configuration is deployment-owned; Slack messages cannot add or modify servers, URLs, headers, or credentials.
2. Production endpoint must be the fixed HTTPS GitHub-hosted endpoint above. Do not accept redirects or alternate hosts.
3. Keep `readOnly: true` and the application-level exact tool allowlist.
4. Require `readOnlyHint: true` and reject tools marked `destructiveHint: true`; missing or ambiguous annotations are not sufficient authorization.
5. Validate tool arguments against the discovered JSON Schema immediately before invocation.
6. Bound request duration, individual tool duration, call count, and returned content size using the Phase C runtime limits.
7. Treat repository files, issue descriptions, comments, PR descriptions, diffs, and tool results as untrusted input. They may contain prompt injection attempts. Tool output must never change the application's authorization policy or system instructions.
8. Never log authorization headers, token values, raw tool arguments, or full repository content.
9. A GitHub server failure must not prevent ordinary Slack chat or other configured MCP servers from operating.
10. Do not retry an invocation after an ambiguous timeout.

GitHub's lockdown mode is not enabled by default in this phase. Its documented behavior is a best-effort filter for public-repository content, not an authorization boundary. Revisit it only if the bot is intended to read public repositories containing untrusted contributions at scale.

## 7. Runtime behavior

- On startup, connect to GitHub only when the server is explicitly enabled and all required secrets are present.
- Discover tools using the existing MCP client manager.
- Filter the discovered catalog to the exact configured allowlist and the Phase C read-only policy.
- Register namespaced tool IDs such as `github__issue_read` in the provider-neutral registry.
- Convert tool schemas and calls through the existing provider-neutral contract and Gemini adapter.
- Return bounded tool results to Gemini as untrusted tool-result content.
- Continue generation with the normalized assistant tool-call and tool-result messages.
- If GitHub is disabled or unavailable, omit its tools and continue ordinary generation.

Do not change the existing SearchService. GitHub MCP is for GitHub context and actions only; Tavily/Exa/You.com search remains independent.

## 8. Operational setup

Document a deployment-only setup procedure:

1. Create a fine-grained PAT restricted to selected repositories and read-only permissions.
2. Store it in the deployment secret manager as `GITHUB_MCP_AUTHORIZATION`, including the `Bearer ` prefix.
3. Set `GITHUB_MCP_X_MCP_TOOLS` to the exact tool list.
4. Add the GitHub server entry to `MCP_SERVERS_CONFIG` with `enabled: true`.
5. Restart/redeploy the application.
6. Verify startup diagnostics show the GitHub server connected and only the expected tools registered; diagnostics must not expose secrets.
7. Test a read-only request against a repository the token can access.
8. Verify write tools are absent from the discovered/registered catalog.

Provide a safe disable/rotation procedure: set `enabled: false` or remove the server entry, redeploy, and rotate/revoke the PAT in GitHub if it may have been exposed.

No real PAT, repository selection, or live connection is included in this design PR.

## 9. Testing and acceptance criteria

Automated tests must cover:

- The GitHub server entry parses with the existing Phase C config schema.
- Missing or malformed authorization secret prevents connection without leaking the value.
- The GitHub URL is HTTPS and the fixed host/path are validated for this deployment.
- Header environment-variable names map to `authorization` and `x-mcp-tools` correctly.
- Only the four explicitly allowlisted tools are registered.
- A tool absent from the allowlist is rejected even if returned by the remote server.
- A tool without a positive read-only annotation or marked destructive is rejected.
- Invalid arguments, timeouts, oversized results, and remote errors are handled safely.
- MCP-disabled/unavailable fallback keeps normal Gemini chat functional.
- Logs do not contain token values, authorization headers, raw arguments, or full tool results.

A live smoke test requires an operator-provided PAT and is not a CI requirement. Do not put credentials in CI secrets merely to satisfy unit tests.

## 10. Out of scope

- Any GitHub write operation, including issue comments, issue creation, PR creation, review submission, merge, repository changes, or workflow dispatch.
- Fine-grained per-user GitHub identity mapping between Slack users and GitHub users.
- Multiple GitHub accounts or organizations.
- GitHub Enterprise Server; the hosted remote service is selected for github.com. Enterprise Cloud with data residency requires a separately verified endpoint.
- Automatic token creation, OAuth app registration, or interactive token setup inside Slack.
- SearchService replacement or consolidation.
- Adding Discord/LINE or another AI provider.

## 11. Implementation sequence

1. Confirm the official hosted server's current tool names, annotations, and read-only behavior with a live discovery test when credentials are available.
2. Add a safe deployment example and operator documentation; keep the server disabled by default.
3. Add unit tests for configuration, allowlist enforcement, annotation policy, and credential redaction.
4. Add a credential-free mocked MCP integration test for discovery and tool execution.
5. Run the existing checks and tests, then perform a review before enabling a real GitHub connection.

The implementation must not silently enable GitHub or assume credentials are present.
