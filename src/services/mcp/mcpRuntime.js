import logger from "../../utils/logger.js";
import { parseMcpServerConfig } from "./mcpConfig.js";
import { createMcpClientAdapter } from "./mcpClientAdapter.js";
import { createMcpToolRegistry } from "./mcpToolRegistry.js";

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
          effectiveConfig = parseMcpServerConfig();
        } catch {
          logger.error("MCP configuration is invalid; MCP tools remain disabled");
          effectiveConfig = [];
        }
      }
      await Promise.all(effectiveConfig.filter(server => server.enabled).map(async server => {
        try {
          const client = await adapter.connect(server);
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
