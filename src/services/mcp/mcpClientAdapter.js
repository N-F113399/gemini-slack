import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

function withTimeout(promise, timeoutMs, label, onTimeout = null) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => {
        try { onTimeout?.(); } catch {}
        reject(Object.assign(new Error(label), { code: "MCP_TIMEOUT" }));
      }, timeoutMs);
      timer.unref?.();
    }),
  ]).finally(() => clearTimeout(timer));
}

export function createMcpClientAdapter({
  ClientImpl = Client,
  TransportImpl = StreamableHTTPClientTransport,
} = {}) {
  return {
    async connect(server) {
      const client = new ClientImpl({ name: "gemini-slack", version: "1.0.0" });
      const transport = new TransportImpl(new URL(server.url), {
        requestInit: { headers: server.headers, redirect: "error" },
      });
      try {
        await withTimeout(
          client.connect(transport),
          server.timeoutMs,
          "MCP connection timed out",
          () => { void client.close().catch(() => {}); },
        );
      } catch (error) {
        await client.close().catch(() => {});
        throw error;
      }
      return {
        async listTools() {
          return withTimeout(
            client.listTools(),
            server.timeoutMs,
            "MCP tool discovery timed out",
            () => { void client.close().catch(() => {}); },
          );
        },
        async callTool(name, args, signal) {
          return withTimeout(
            client.callTool(
              { name, arguments: args },
              undefined,
              { signal, timeout: server.timeoutMs },
            ),
            server.timeoutMs + 250,
            "MCP tool invocation timed out",
            () => { void client.close().catch(() => {}); },
          );
        },
        async close() {
          await withTimeout(
            client.close(),
            Math.min(server.timeoutMs, 3000),
            "MCP client shutdown timed out",
          ).catch(() => {});
        },
      };
    },
  };
}
