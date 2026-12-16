import test from "node:test";
import assert from "node:assert/strict";
import { createMcpClientAdapter } from "../src/services/mcp/mcpClientAdapter.js";

test("MCP adapter connects with Streamable HTTP and forwards bounded tool requests", async () => {
  let connectedTransport;
  let clientOptions;
  let callArguments;
  class FakeClient {
    constructor(info, options) { this.info = info; clientOptions = options; }
    async connect(transport) { connectedTransport = transport; }
    async listTools() { return { tools: [] }; }
    async callTool(...args) { callArguments = args; return { content: [] }; }
    async close() {}
  }
  class FakeTransport {
    constructor(url, options) { this.url = url; this.options = options; }
  }
  const adapter = createMcpClientAdapter({ ClientImpl: FakeClient, TransportImpl: FakeTransport });
  const server = {
    url: "https://mcp.example.com/mcp",
    headers: { authorization: "Bearer test" },
    timeoutMs: 2000,
  };
  const client = await adapter.connect(server);
  assert.equal(connectedTransport.url.href, server.url);
  assert.deepEqual(clientOptions.versionNegotiation, { mode: "auto" });
  assert.deepEqual(connectedTransport.options.requestInit.headers, server.headers);
  assert.equal(connectedTransport.options.requestInit.redirect, "error");
  await client.callTool("get_issue", { number: 5 }, null);
  assert.deepEqual(callArguments[0], { name: "get_issue", arguments: { number: 5 } });
  assert.equal(callArguments[1].timeout, 2000);
  await client.close();
});
