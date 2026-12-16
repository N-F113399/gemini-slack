import logger from "../../utils/logger.js";
import { parseMcpServerConfig } from "./mcpConfig.js";
import { createMcpClientAdapter } from "./mcpClientAdapter.js";
import { createMcpToolRegistry } from "./mcpToolRegistry.js";

function delay(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }

async function connectWithRetry(adapter, server) {
  let lastError;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try { return await adapter.connect(server); } catch (error) {
      lastError = error;
      if (attempt < 2) await delay(250 * (2 ** attempt));
    }
  }
  throw lastError;
}

export function createMcpRuntime({
  config = null,
  adapter = createMcpClientAdapter(),
  registry = createMcpToolRegistry({ logger }),
} = {}) {
  let started = false;
  let startPromise = null;
  let effectiveConfig = config;

  async function start() {
    if (started) return registry;
    if (startPromise) return startPromise;
    startPromise = (async () => {
      if (effectiveConfig === null) {
        try {
          effectiveConfig = parseMcpServerConfig(undefined, {
            isolateServerErrors: true,
            onServerError: serverId => logger.warn(`MCP server configuration rejected (${serverId}): invalid_config`),
          });
        } catch {
          logger.error("MCP configuration is invalid; MCP tools remain disabled");
          effectiveConfig = [];
        }
      }
      await Promise.all(effectiveConfig.filter(server => server.enabled).map(async server => {
        try {
          const client = await connectWithRetry(adapter, server);
          registry.registerServer(server, client);
        } catch (error) {
          logger.warn(`MCP server connection failed (${server.id}): ${error?.code || "connection_error"}`);
        }
      }));
      await registry.discover();
      started = true;
      return registry;
    })();
    try { return await startPromise; } finally { startPromise = null; }
  }

  async function close() {
    if (startPromise) await startPromise.catch(() => {});
    started = false;
    await registry.close();
  }

  return Object.freeze({ start, close, registry });
}

let defaultRuntime = null;
export function getMcpRuntime() {
  if (!defaultRuntime) defaultRuntime = createMcpRuntime();
  return defaultRuntime;
}
