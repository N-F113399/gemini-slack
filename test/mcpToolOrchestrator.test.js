import test from "node:test";
import assert from "node:assert/strict";
import { generateWithMcpTools } from "../src/services/mcp/mcpToolOrchestrator.js";

test("orchestrator executes tool calls and continues provider generation", async () => {
  const requests = [];
  const provider = {
    capabilities: { toolCalling: true },
    async generate(request) {
      requests.push(request);
      if (requests.length === 1) {
        return {
          content: "",
          usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
          toolCalls: [{ id: "call-1", name: "github__get_issue", arguments: { number: 3 }, providerMetadata: { thoughtSignature: "sig" } }],
        };
      }
      return { content: "Issue 3 is open", usage: { inputTokens: 20, outputTokens: 10, totalTokens: 30 }, toolCalls: [] };
    },
  };
  const registry = {
    getDefinitions: () => [{
      name: "github__get_issue",
      description: "Read issue",
      inputSchema: { type: "object" },
    }],
    async execute(call) {
      assert.equal(call.name, "github__get_issue");
      return { name: call.name, content: '{"title":"Issue 3"}', isError: false };
    },
  };

  const result = await generateWithMcpTools({
    provider,
    messages: [{ role: "user", content: [{ type: "text", text: "Check issue 3" }] }],
    registry,
  });
  assert.equal(result.content, "Issue 3 is open");
  assert.deepEqual(result.usage, { inputTokens: 30, outputTokens: 15, totalTokens: 45 });
  assert.equal(requests.length, 2);
  assert.equal(requests[0].tools[0].name, "github__get_issue");
  assert.equal(requests[1].messages.at(-2).role, "assistant");
  assert.equal(requests[1].messages.at(-2).content[0].providerMetadata.thoughtSignature, "sig");
  assert.equal(requests[1].messages.at(-1).role, "tool");
  assert.equal(requests[1].messages.at(-1).content[0].name, "github__get_issue");
});

test("orchestrator preserves normal generation when MCP has no available tools", async () => {
  let received;
  const provider = { async generate(request) { received = request; return { content: "normal", toolCalls: [] }; } };
  const messages = [{ role: "user", content: [{ type: "text", text: "hello" }] }];
  const result = await generateWithMcpTools({ provider, messages, registry: { getDefinitions: () => [] } });
  assert.equal(result.content, "normal");
  assert.deepEqual(received.messages, messages);
  assert.equal("tools" in received, false);
});

test("orchestrator stops when the model exceeds the tool-call budget", async () => {
  const provider = {
    capabilities: { toolCalling: true },
    async generate() {
      return {
        toolCalls: [
          { name: "tool_a", arguments: {} },
          { name: "tool_b", arguments: {} },
        ],
      };
    },
  };
  const registry = {
    getDefinitions: () => [{ name: "tool_a" }, { name: "tool_b" }],
    async execute() { throw new Error("must not execute"); },
  };
  await assert.rejects(
    generateWithMcpTools({ provider, messages: [], registry, maxToolCalls: 1 }),
    error => error.code === "MCP_TOOL_LIMIT",
  );
});
