import logger from "../../utils/logger.js";
import { parseMcpServerConfig } from "./mcpConfig.js";
import { createMcpClientAdapter } from "./mcpClientAdapter.js";
import { createMcpToolRegistry } from "./mcpToolRegistry.js";

export function createMcpRuntime({
  config = parseMcpServerConfig(),
  adapter = createMcpClientAdapter(),
  registry = createMcpToolRegistry({ logger }),
} = {}) {
  let started = false;
  let startPromise = null;

  async function start() {
    if (started) return registry;
    if (startPromise) return startPromise;
    startPromise = (async () => {
      await Promise.all(config.filter(server => server.enabled).map(async server => {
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
