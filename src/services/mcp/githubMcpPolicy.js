export const GITHUB_MCP_ENDPOINT = "https://api.githubcopilot.com/mcp/readonly";

export const GITHUB_MCP_READ_ONLY_TOOLS = Object.freeze([
  "get_file_contents",
  "issue_read",
  "search_issues",
  "pull_request_read",
]);

const GITHUB_MCP_ALLOWED_TOOL_SET = new Set(GITHUB_MCP_READ_ONLY_TOOLS);

function sameStringSet(left, right) {
  return left.length === right.length
    && left.every((value, index) => value === right[index]);
}

export function validateGitHubMcpServerConfig(server) {
  if (server?.id !== "github") return server;

  if (server.url !== GITHUB_MCP_ENDPOINT) {
    throw new Error("GitHub MCP must use the official hosted read-only endpoint");
  }
  if (server.readOnly !== true) {
    throw new Error("GitHub MCP must be configured as read-only");
  }
  if (!Array.isArray(server.allowedTools) || server.allowedTools.length === 0
    || server.allowedTools.some(name => !GITHUB_MCP_ALLOWED_TOOL_SET.has(name))) {
    throw new Error("GitHub MCP contains a tool outside the approved read-only allowlist");
  }

  if (!server.enabled) return server;

  const configuredTools = server.headers?.["x-mcp-tools"];
  if (typeof configuredTools !== "string" || !configuredTools.trim()) {
    throw new Error("GitHub MCP requires an explicit X-MCP-Tools header");
  }
  const requestedTools = configuredTools.split(",").map(name => name.trim()).filter(Boolean);
  if (new Set(requestedTools).size !== requestedTools.length
    || !sameStringSet(requestedTools, server.allowedTools)) {
    throw new Error("GitHub MCP X-MCP-Tools must exactly match the application allowlist");
  }

  const authorization = server.headers?.authorization;
  if (typeof authorization !== "string" || !authorization.startsWith("Bearer ")
    || authorization.length <= "Bearer ".length) {
    throw new Error("GitHub MCP requires a Bearer token");
  }

  if (Object.keys(server.headers).some(name => !["authorization", "x-mcp-tools"].includes(name))) {
    throw new Error("GitHub MCP contains an unsupported custom header");
  }

  return server;
}
