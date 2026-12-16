import test from "node:test";
import assert from "node:assert/strict";
import { createMcpRuntime } from "../src/services/mcp/mcpRuntime.js";

test("MCP runtime retries connection a bounded number of times", async () => {
  let attempts = 0;
  let registered = 0;
  let discoveries = 0;
  const runtime = createMcpRuntime({
    config: [{
      id: "github",
      enabled: true,
      timeoutMs: 1000,
    }],
    adapter: {
      async connect() {
        attempts += 1;
        if (attempts < 3) throw new Error("temporary network failure");
        return { async close() {} };
      },
    },
    registry: {
      registerServer() { registered += 1; },
      async discover() { discoveries += 1; },
      getDefinitions() { return []; },
      async close() {},
    },
  });
  await runtime.start();
  assert.equal(attempts, 3);
  assert.equal(registered, 1);
  assert.equal(discoveries, 1);
  await runtime.close();
});

test("MCP runtime isolates a server that fails connection", async () => {
  const registered = [];
  const runtime = createMcpRuntime({
    config: [
      { id: "broken", enabled: true, timeoutMs: 1000 },
      { id: "healthy", enabled: true, timeoutMs: 1000 },
    ],
    adapter: {
      async connect(server) {
        if (server.id === "broken") throw new Error("connection failed");
        return { async close() {} };
      },
    },
    registry: {
      registerServer(config) { registered.push(config.id); },
      async discover() {},
      getDefinitions() { return []; },
      async close() {},
    },
  });
  await runtime.start();
  assert.deepEqual(registered, ["healthy"]);
  await runtime.close();
});

test("MCP runtime waits for in-flight startup before closing clients", async () => {
  let resolveConnect;
  let closed = false;
  const runtime = createMcpRuntime({
    config: [{ id: "github", enabled: true, timeoutMs: 1000 }],
    adapter: {
      connect() {
        return new Promise(resolve => {
          resolveConnect = resolve;
        });
      },
    },
    registry: {
      registerServer() {},
      async discover() {},
      getDefinitions() { return []; },
      async close() { closed = true; },
    },
  });
  const starting = runtime.start();
  await Promise.resolve();
  const closing = runtime.close();
  resolveConnect({ async close() {} });
  await Promise.all([starting, closing]);
  assert.equal(closed, true);
});
