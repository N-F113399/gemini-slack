const DEFAULT_MAX_TOOL_CALLS = 5;
const DEFAULT_MAX_ROUNDS = 4;
const DEFAULT_REQUEST_TIMEOUT_MS = 45000;

export async function generateWithMcpTools({
  provider,
  messages,
  registry,
  signal = null,
  maxToolCalls = DEFAULT_MAX_TOOL_CALLS,
  maxRounds = DEFAULT_MAX_ROUNDS,
  requestTimeoutMs = DEFAULT_REQUEST_TIMEOUT_MS,
} = {}) {
  if (!provider || typeof provider.generate !== "function") throw new TypeError("provider.generate is required");
  if (!Array.isArray(messages)) throw new TypeError("messages must be an array");
  const tools = registry?.getDefinitions?.() || [];
  if (tools.length === 0) return provider.generate({ messages, signal });

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(new Error("MCP request deadline exceeded")), requestTimeoutMs);
  timeout.unref?.();
  const abortFromParent = () => controller.abort(signal.reason);
  if (signal) {
    if (signal.aborted) abortFromParent();
    else signal.addEventListener("abort", abortFromParent, { once: true });
  }

  const conversation = [...messages];
  let callsExecuted = 0;
  try {
    for (let round = 0; round < maxRounds; round += 1) {
      if (controller.signal.aborted) throw Object.assign(new Error("AI request deadline exceeded"), { code: "MCP_DEADLINE" });
      const result = await provider.generate({
        messages: conversation,
        tools,
        signal: controller.signal,
      });
      if (!Array.isArray(result?.toolCalls) || result.toolCalls.length === 0) return result;
      if (callsExecuted + result.toolCalls.length > maxToolCalls) {
        throw Object.assign(new Error("AI tool-call limit exceeded"), { code: "MCP_TOOL_LIMIT" });
      }

      conversation.push({
        role: "assistant",
        content: [
          ...(result.content ? [{ type: "text", text: result.content }] : []),
          ...result.toolCalls.map(call => ({
          type: "tool-call",
          id: call.id,
          name: call.name,
          arguments: call.arguments,
        })),
        ],
      });
      const toolResults = [];
      for (const call of result.toolCalls) {
        if (controller.signal.aborted) throw Object.assign(new Error("AI request deadline exceeded"), { code: "MCP_DEADLINE" });
        const executed = await registry.execute(call, { signal: controller.signal });
        callsExecuted += 1;
        toolResults.push({
          type: "tool-result",
          id: call.id,
          name: executed.name,
          content: executed.content,
          isError: executed.isError,
        });
      }
      conversation.push({ role: "tool", content: toolResults });
    }
    throw Object.assign(new Error("AI tool-call round limit exceeded"), { code: "MCP_TOOL_LIMIT" });
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener("abort", abortFromParent);
  }
}
