import { generate as generateGemini } from "../../gemini/geminiService.js";
import { createAiGenerationResult } from "../aiProvider.js";

function toGeminiPart(part) {
  if (!part || typeof part !== "object") {
    throw new TypeError("AI message content parts must be objects");
  }
  if (part.type === "text" && typeof part.text === "string") {
    return { text: part.text };
  }
  if (part.type === "binary" && part.data && typeof part.mimeType === "string") {
    return {
      inlineData: {
        mimeType: part.mimeType,
        data: Buffer.from(part.data).toString("base64"),
      },
    };
  }
  if (part.type === "tool-call" && typeof part.name === "string") {
    return { functionCall: { name: part.name, args: part.arguments || {} } };
  }
  if (part.type === "tool-result" && typeof part.name === "string") {
    return { functionResponse: { name: part.name, response: part.content ?? {} } };
  }
  throw new TypeError(`Unsupported provider-neutral AI content part: ${part.type || "unknown"}`);
}

function toGeminiRequest({ messages = [], tools = [], model, generationOptions = {} } = {}) {
  if (!Array.isArray(messages)) throw new TypeError("messages must be an array");
  if (!Array.isArray(tools)) throw new TypeError("tools must be an array");
  if (!generationOptions || typeof generationOptions !== "object" || Array.isArray(generationOptions)) {
    throw new TypeError("generationOptions must be an object");
  }

  const systemMessage = messages.find(message => message?.role === "system");
  const systemPrompt = (systemMessage?.content || [])
    .filter(part => part?.type === "text")
    .map(part => part.text)
    .join("\n");

  const contents = messages
    .filter(message => message?.role !== "system")
    .map(message => ({
      role: message?.role === "assistant" ? "model" : "user",
      parts: (message?.content || []).map(toGeminiPart),
    }));

  const geminiTools = tools.map(tool => {
    if (!tool || typeof tool.name !== "string" || !tool.name.trim()) {
      throw new TypeError("AI tool name is required");
    }
    if (typeof tool.description !== "string" || !tool.description.trim()) {
      throw new TypeError("AI tool description is required");
    }
    if (!tool.inputSchema || typeof tool.inputSchema !== "object" || Array.isArray(tool.inputSchema)) {
      throw new TypeError("AI tool inputSchema is required");
    }
    return {
      name: tool.name,
      description: tool.description,
      parameters: tool.inputSchema,
    };
  });

  return {
    contents,
    tools: geminiTools,
    systemPrompt,
    ...(typeof model === "string" && model ? { model } : {}),
    generationOptions,
  };
}

export function createGeminiProvider({ generateImpl = generateGemini } = {}) {
  if (typeof generateImpl !== "function") throw new TypeError("generateImpl must be a function");

  return {
    id: "gemini",
    capabilities: Object.freeze({
      textGeneration: true,
      multimodalInput: true,
      toolCalling: true,
    }),
    async generate(request = {}) {
      const normalized = toGeminiRequest(request);
      const result = await generateImpl({
        contents: normalized.contents,
        systemPrompt: normalized.systemPrompt,
        ...(normalized.model ? { model: normalized.model } : {}),
        tools: normalized.tools,
        generationOptions: normalized.generationOptions,
        signal: request.signal,
      });
      const usage = result?.usage || {};
      const toolCalls = Array.isArray(result?.toolCalls) ? result.toolCalls : [];
      return createAiGenerationResult({
        provider: "gemini",
        model: result?.model || process.env.GEMINI_MODEL || "gemini-flash-lite-latest",
        content: typeof result?.text === "string" ? result.text : "",
        toolCalls,
        finishReason: toolCalls.length > 0 ? "tool_calls" : "stop",
        usage: {
          inputTokens: usage.promptTokenCount ?? usage.inputTokenCount,
          outputTokens: usage.candidatesTokenCount ?? usage.outputTokenCount,
          totalTokens: usage.totalTokenCount,
        },
      });
    },
  };
}

export { toGeminiPart, toGeminiRequest };
