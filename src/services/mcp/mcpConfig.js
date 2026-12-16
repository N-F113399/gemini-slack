import { validateGitHubMcpServerConfig } from "./githubMcpPolicy.js";
import { validateContext7McpServerConfig } from "./context7McpPolicy.js";

const SERVER_ID_PATTERN = /^[a-z][a-z0-9-]{0,31}$/;
const TOOL_NAME_PATTERN = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const ENV_NAME_PATTERN = /^[A-Z][A-Z0-9_]{0,127}$/;
const ALLOWED_SERVER_KEYS = new Set([
  "id", "enabled", "transport", "url", "headersEnv", "allowedTools", "readOnly", "timeoutMs",
]);
const MAX_SERVERS = 10;
const DEFAULT_TIMEOUT_MS = 10000;

function assertOnlyKeys(value, allowed, label) {
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) throw new Error(`Unknown ${label} field`);
  }
}

function validateServerUrl(rawUrl, { nodeEnv = process.env.NODE_ENV } = {}) {
  if (typeof rawUrl !== "string" || rawUrl.length > 2048) {
    throw new Error("MCP server URL must be a valid URL");
  }
  let url;
  try { url = new URL(rawUrl); } catch { throw new Error("MCP server URL must be a valid URL"); }
  if (url.username || url.password || url.hash || url.search) {
    throw new Error("MCP server URL must not contain credentials, query parameters, or a fragment");
  }
  const localHost = ["localhost", "127.0.0.1", "::1", "[::1]"].includes(url.hostname);
  if (nodeEnv === "test") {
    if (url.protocol !== "https:" && !(url.protocol === "http:" && localHost)) {
      throw new Error("MCP test URLs must use HTTPS or localhost HTTP");
    }
  } else if (url.protocol !== "https:") {
    throw new Error("MCP server URLs must use HTTPS");
  }
  return url.toString();
}

function resolveHeaders(headersEnv, env, enabled, serverId) {
  if (!Array.isArray(headersEnv) || headersEnv.length > 10) {
    throw new Error("MCP headersEnv must be an array");
  }
  const headers = {};
  const seen = new Set();
  const headerNames = new Set();
  for (const envName of headersEnv) {
    if (typeof envName !== "string" || !ENV_NAME_PATTERN.test(envName)) {
      throw new Error("MCP header environment variable name is invalid");
    }
    if (seen.has(envName)) throw new Error("Duplicate MCP header environment variable");
    seen.add(envName);
    const prefix = `${serverId.toUpperCase().replaceAll("-", "_")}_MCP_`;
    if (!envName.startsWith(prefix)) throw new Error("MCP header environment variable must use the server-specific prefix");
    const suffix = envName.slice(prefix.length);
    if (!suffix || !/^[A-Z][A-Z0-9_]*$/.test(suffix)) {
      throw new Error("MCP header environment variable must end with a header name");
    }
    const headerName = suffix.replaceAll("_", "-").toLowerCase();
    if (!/^[a-z0-9-]+$/.test(headerName) || ["host", "content-length", "connection"].includes(headerName)) {
      throw new Error("MCP header name is not permitted");
    }
    if (headerNames.has(headerName)) throw new Error("Duplicate MCP header name");
    headerNames.add(headerName);
    if (!enabled) continue;
    const value = env[envName];
    if (typeof value !== "string" || !value.trim() || value.length > 8192 || [...value].some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)) {
      throw new Error("A configured MCP header secret is missing or invalid");
    }
    headers[headerName] = value;
  }
  return Object.freeze(headers);
}

export function parseMcpServerConfig(raw = process.env.MCP_SERVERS_CONFIG, {
  env = process.env,
  nodeEnv = process.env.NODE_ENV,
  isolateServerErrors = false,
  onServerError = null,
} = {}) {
  if (raw === undefined || raw === null || raw === "") {
    return Object.freeze([]);
  }
  let parsed;
  try { parsed = typeof raw === "string" ? JSON.parse(raw) : raw; } catch {
    throw new Error("MCP_SERVERS_CONFIG must contain valid JSON");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("MCP_SERVERS_CONFIG must be an object");
  }
  assertOnlyKeys(parsed, new Set(["servers"]), "configuration");
  if (!Array.isArray(parsed.servers) || parsed.servers.length > MAX_SERVERS) {
    throw new Error(`MCP_SERVERS_CONFIG servers must be an array of at most ${MAX_SERVERS} entries`);
  }

  const ids = new Set();
  const servers = [];
  for (const server of parsed.servers) {
    const serverId = typeof server?.id === "string" && SERVER_ID_PATTERN.test(server.id) ? server.id : "unknown";
    try {
      if (!server || typeof server !== "object" || Array.isArray(server)) {
        throw new Error("Each MCP server configuration must be an object");
      }
      assertOnlyKeys(server, ALLOWED_SERVER_KEYS, "server");
      if (typeof server.id !== "string" || !SERVER_ID_PATTERN.test(server.id) || ids.has(server.id)) {
        throw new Error("MCP server IDs must be unique lowercase identifiers");
      }
      ids.add(server.id);
      if (typeof server.enabled !== "boolean") throw new Error("MCP server enabled must be a boolean");
      if (server.transport !== "streamable-http") throw new Error("Only streamable-http MCP transport is supported");
      if (server.readOnly !== true) throw new Error("MCP servers must explicitly declare readOnly=true");
      if (!Array.isArray(server.allowedTools) || server.allowedTools.length > 50) {
        throw new Error("MCP allowedTools must be an array of at most 50 exact tool names");
      }
      const toolNames = new Set();
      for (const name of server.allowedTools) {
        if (typeof name !== "string" || !TOOL_NAME_PATTERN.test(name) || toolNames.has(name)
          || `${server.id}__${name}`.length > 64) {
          throw new Error("MCP allowedTools contains an invalid or duplicate tool name");
        }
        toolNames.add(name);
      }
      const timeoutMs = server.timeoutMs ?? DEFAULT_TIMEOUT_MS;
      if (!Number.isInteger(timeoutMs) || timeoutMs < 1000 || timeoutMs > 30000) {
        throw new Error("MCP timeoutMs must be an integer between 1000 and 30000");
      }
      const normalizedServer = Object.freeze({
        id: server.id,
        enabled: server.enabled,
        transport: server.transport,
        url: validateServerUrl(server.url, { nodeEnv }),
        headers: resolveHeaders(server.headersEnv ?? [], env, server.enabled, server.id),
        allowedTools: Object.freeze([...toolNames]),
        readOnly: true,
        timeoutMs,
      });
      validateGitHubMcpServerConfig(normalizedServer);
      validateContext7McpServerConfig(normalizedServer);
      servers.push(normalizedServer);
    } catch (error) {
      if (!isolateServerErrors) throw error;
      onServerError?.(serverId);
    }
  }
  return Object.freeze(servers);
}
