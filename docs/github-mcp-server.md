# GitHub MCP Server Setup

This guide configures the official GitHub-hosted remote MCP server for read-only repository context. The integration is optional and remains disabled until explicitly enabled in deployment configuration.

## Endpoint and protocol

- Remote endpoint: `https://api.githubcopilot.com/mcp/readonly`
- Transport: MCP Streamable HTTP
- Authentication: `Authorization: Bearer <fine-grained PAT>`
- Tool selection: `X-MCP-Tools`
- Application server ID: `github`

The application validates the exact endpoint and only accepts the initial approved tool names. Do not point the `github` server ID at a proxy, local process, GitHub Enterprise Server, or another host. A different deployment target requires a separate security review.

## Initial tool allowlist

| Tool | Purpose |
| --- | --- |
| `get_file_contents` | Read repository files and directory contents |
| `issue_read` | Read issue details |
| `search_issues` | Search issues |
| `pull_request_read` | Read pull request details |

The list is deliberately small. The application sends the same list in the `X-MCP-Tools` header and enforces it again after discovery. The MCP registry additionally requires `readOnlyHint: true` and rejects `destructiveHint: true`. If the hosted service changes tool names or annotations, discovery fails closed; update the reviewed policy and tests before enabling a changed tool.

## Fine-grained PAT

Create a fine-grained personal access token in GitHub:

1. Set the resource owner to the account or organization that owns the target repositories.
2. Restrict repository access to only the repositories the bot must read.
3. Grant repository metadata read access as required by GitHub.
4. Grant `Contents: read` for file retrieval.
5. Grant `Issues: read` for issue retrieval and search.
6. Grant `Pull requests: read` for pull request retrieval.
7. Do not grant write permissions.
8. Complete any organization approval or SSO authorization required by policy.

The exact permissions required can vary with the requested repository data and GitHub's permission model. Start with the narrowest permissions and expand only when a tested read operation demonstrates a specific missing permission. Do not use a classic PAT with broad `repo` access as the default.

Never paste the token into Slack, source code, `MCP_SERVERS_CONFIG`, a PR, or a normal chat message. Store it only in the deployment's secret manager.

## Deployment configuration

Set these secret/environment values in the deployment environment:

- `GITHUB_MCP_AUTHORIZATION`: `Bearer <fine-grained PAT>`
- `GITHUB_MCP_X_MCP_TOOLS`: `get_file_contents,issue_read,search_issues,pull_request_read`

Add this server entry to `MCP_SERVERS_CONFIG`:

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

The sample intentionally sets `enabled` to `false`. After adding and verifying the secrets, explicitly change it to `true` in the deployment environment and redeploy. Do not commit deployment secrets or a live enabled configuration to the repository.

The application validates that:
- the URL is exactly the GitHub-hosted read-only endpoint;
- all tool names belong to the approved read-only allowlist;
- the `X-MCP-Tools` header matches the application allowlist exactly and in the same order;
- the authorization value uses the Bearer scheme;
- no additional custom headers are supplied.

## Verification after enabling

1. Check startup logs for a successful GitHub MCP connection and discovery. Logs must not print headers, token values, or tool arguments.
2. Confirm that only `github__get_file_contents`, `github__issue_read`, `github__search_issues`, and `github__pull_request_read` are available.
3. Ask the bot to read a known file, issue, or pull request from a repository included in the token.
4. Confirm that a repository outside the token's selected repository scope is inaccessible.
5. Confirm no write tools are exposed. Do not test by attempting a real write operation.
6. Confirm ordinary chat still works when the GitHub server is disabled or unavailable.

A credential-free mocked test suite covers configuration, discovery policy, schema validation, and invocation behavior. CI does not require a PAT or a live GitHub MCP connection.

## Disable and rotate

To disable the integration, set `enabled: false` or remove the GitHub entry from `MCP_SERVERS_CONFIG`, then redeploy. If the token may have been exposed, revoke it in GitHub and create a replacement with the same least-privilege scope. Update the deployment secret and redeploy.

## Security boundaries

- The GitHub token's repository selection and permissions are the primary authorization boundary.
- The remote `/readonly` endpoint and `X-MCP-Tools` header reduce the remote tool surface.
- The application independently enforces the exact allowlist and read-only annotations.
- Repository files, issues, comments, and pull request content remain untrusted external data and may contain prompt injection attempts.
- SearchService remains separate; GitHub MCP is not used as a replacement for Tavily, Exa, or You.com.
- No write operation, token creation, or per-Slack-user GitHub identity mapping is supported in this phase.

Official references:
- [GitHub MCP Server](https://github.com/github/github-mcp-server)
- [Remote server configuration](https://github.com/github/github-mcp-server/blob/main/docs/remote-server.md)
- [GitHub changelog: tool-specific configuration](https://github.blog/changelog/2025-12-10-the-github-mcp-server-adds-support-for-tool-specific-configuration-and-more/)
