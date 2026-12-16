export const CONTEXT7_MCP_ENDPOINT = "https://mcp.context7.com/mcp";

export const CONTEXT7_MCP_READ_ONLY_TOOLS = Object.freeze([
  "resolve-library-id",
  "query-docs",
]);

const CONTEXT7_MCP_ALLOWED_TOOL_SET = new Set(CONTEXT7_MCP_READ_ONLY_TOOLS);

export function validateContext7McpServerConfig(server) {
  if (server?.id !== "context7") return server;

  if (server.url !== CONTEXT7_MCP_ENDPOINT) {
    throw new Error("Context7 MCP must use the official hosted endpoint");
  }
  if (server.readOnly !== true) {
    throw new Error("Context7 MCP must be configured as read-only");
  }
  if (!Array.isArray(server.allowedTools)
    || server.allowedTools.length !== CONTEXT7_MCP_READ_ONLY_TOOLS.length
    || server.allowedTools.some((name, index) =>
      !CONTEXT7_MCP_ALLOWED_TOOL_SET.has(name) || name !== CONTEXT7_MCP_READ_ONLY_TOOLS[index])) {
    throw new Error("Context7 MCP must use the exact approved core tool allowlist");
  }

  const headerNames = Object.keys(server.headers ?? {});
  if (headerNames.some(name => name !== "authorization")) {
    throw new Error("Context7 MCP only supports optional Bearer authentication");
  }
  const authorization = server.headers?.authorization;
  if (authorization !== undefined
    && (typeof authorization !== "string"
      || !authorization.startsWith("Bearer ")
      || authorization.length <= "Bearer ".length)) {
    throw new Error("Context7 MCP authorization must use a non-empty Bearer token");
  }

  return server;
}
