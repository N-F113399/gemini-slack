import logger from "../../utils/logger.js";
import { generateContent } from "./geminiClient.js";
import { usageTracker as defaultUsageTracker } from "../usage/usageTracker.js";

const DEFAULT_MODEL = "gemini-flash-lite-latest";
const DEFAULT_RETRY_LIMIT = 5;
const BASE_BACKOFF_MS = 300;
const MAX_BACKOFF_MS = 4000;
const DEFAULT_TIMEOUT_MS = 15000;

function getRetryModelNames() {
  return (process.env.GEMINI_RETRY_MODELS || "").split(",").map(model => model.trim()).filter(Boolean);
}

function isRetryableError(res, data) {
  if (res && (res.status === 429 || res.status === 503 || res.status === 504)) return true;
  const status = data?.error?.status;
  if (status === "RESOURCE_EXHAUSTED" || status === "UNAVAILABLE") return true;
  const message = (data?.error?.message || "").toLowerCase();
  return message.includes("quota") || message.includes("high demand") || message.includes("overloaded") || message.includes("unavailable");
}

function sleep(ms) { return new Promise(resolve => setTimeout(resolve, ms)); }
function backoffDelay(attemptIndex) {
  const exp = Math.min(BASE_BACKOFF_MS * 2 ** Math.max(attemptIndex - 1, 0), MAX_BACKOFF_MS);
  return exp + Math.random() * 200;
}

/**
 * Extract operational metadata without logging prompts or generated content.
 * Exported so the response diagnostics can be tested without calling Gemini.
 */
export function getGeminiResponseDiagnostics(data) {
  const candidate = data?.candidates?.[0];
  const parts = candidate?.content?.parts || [];
  const outputTextLength = parts.reduce(
    (total, part) => total + (typeof part?.text === "string" ? part.text.length : 0),
    0,
  );
  const usage = data?.usageMetadata || {};

  return {
    finishReason: candidate?.finishReason || "UNKNOWN",
    model: data?.modelVersion || null,
    candidateCount: Array.isArray(data?.candidates) ? data.candidates.length : 0,
    outputTextLength,
    partCount: parts.length,
    textPartLengths: parts
      .filter(part => typeof part?.text === "string")
      .map(part => part.text.length),
    nonTextPartCount: parts.filter(part => typeof part?.text !== "string").length,
    promptBlockReason: data?.promptFeedback?.blockReason || null,
    inputTokens: usage.promptTokenCount ?? usage.inputTokenCount ?? 0,
    outputTokens: usage.candidatesTokenCount ?? usage.outputTokenCount ?? 0,
    totalTokens: usage.totalTokenCount ?? null,
  };
}

/**
 * Extract all text parts from the first Gemini candidate in their original order.
 * A candidate may contain multiple parts; non-text parts are intentionally ignored.
 */
export function getGeminiResponseText(data) {
  const parts = data?.candidates?.[0]?.content?.parts || [];
  return parts
    .filter(part => typeof part?.text === "string")
    .map(part => part.text)
    .join("");
}

export function getGeminiResponseToolCalls(data) {
  const parts = data?.candidates?.[0]?.content?.parts || [];
  return parts
    .filter(part => part?.functionCall && typeof part.functionCall.name === "string")
    .map(part => ({
      id: null,
      name: part.functionCall.name,
      arguments: part.functionCall.args && typeof part.functionCall.args === "object"
        ? part.functionCall.args
        : {},
      ...(typeof part.thoughtSignature === "string" ? { providerMetadata: { thoughtSignature: part.thoughtSignature } } : {}),
    }));
}

export async function generate({ contents, systemPrompt, model = null, tools = [], generationOptions = {}, signal = null, retryLimit: retryLimitOverride = null, usageTracker = defaultUsageTracker }) {
  const timeoutMsEnv = Number(process.env.GEMINI_TIMEOUT_MS);
  const timeoutMs = Number.isFinite(timeoutMsEnv) && timeoutMsEnv > 0 ? timeoutMsEnv : DEFAULT_TIMEOUT_MS;
  if (!Number.isFinite(timeoutMsEnv) || timeoutMsEnv <= 0) logger.info(`timeoutMs is invalid; defaulting to ${timeoutMs}`);

  const retryLimitEnv = Number(process.env.GEMINI_RETRY_LIMIT);
  const retryLimit = Number.isInteger(retryLimitOverride) && retryLimitOverride >= 0
    ? Math.min(retryLimitOverride, DEFAULT_RETRY_LIMIT)
    : (Number.isFinite(retryLimitEnv) && retryLimitEnv > 0 ? retryLimitEnv : DEFAULT_RETRY_LIMIT);
  const modelName = model || process.env.GEMINI_MODEL || DEFAULT_MODEL;
  const modelCandidates = [modelName, ...getRetryModelNames().slice(0, retryLimit)];

  let responseModel = modelName;
  let replyText = null;
  let usageMetadata = null;
  let responseData = null;
  let responseFinishReason = "UNKNOWN";
  let lastErrorMsg = null;
  let failed = false;

  for (let index = 0; index < modelCandidates.length; index += 1) {
    const currentModel = modelCandidates[index];
    responseModel = currentModel;
    if (index > 0) {
      const delay = backoffDelay(index);
      logger.info(`⏳ Backing off ${Math.round(delay)}ms before retry`);
      await sleep(delay);
    }
    logger.info(`🔁 Gemini request attempt ${index + 1}/${modelCandidates.length} with model=${currentModel}`);

    let res;
    let data;
    const startedAt = Date.now();
    try {
      const generated = await generateContent({ contents, systemPrompt, modelName: currentModel, timeoutMs, tools, generationOptions, signal });
      res = generated.res;
      data = generated.data;
      if (generated.usageMetadata) usageMetadata = generated.usageMetadata;
    } catch (err) {
      lastErrorMsg = err.message;
      usageTracker.record({ provider: "gemini", service: "gemini", operation: "generate", success: false, latencyMs: Date.now() - startedAt, metadata: { model: currentModel, errorCode: "GEMINI_CLIENT_ERROR" } });
      logger.warn(`Gemini request threw on model=${currentModel} (${err.name}): ${err.message}`);
      if (signal?.aborted || index === modelCandidates.length - 1) { failed = true; break; }
      continue;
    }

    const diagnostics = getGeminiResponseDiagnostics(data);
    logger.info(
      `Gemini response diagnostics: httpStatus=${res.status}, model=${diagnostics.model || currentModel}, finishReason=${diagnostics.finishReason}, candidates=${diagnostics.candidateCount}, parts=${diagnostics.partCount}, textPartLengths=${diagnostics.textPartLengths.join(",") || "none"}, nonTextParts=${diagnostics.nonTextPartCount}, outputTextLength=${diagnostics.outputTextLength}, inputTokens=${diagnostics.inputTokens}, outputTokens=${diagnostics.outputTokens}, totalTokens=${diagnostics.totalTokens ?? "unknown"}, promptBlockReason=${diagnostics.promptBlockReason || "none"}`,
    );
    if (diagnostics.finishReason !== "STOP" && diagnostics.finishReason !== "UNKNOWN") {
      logger.warn(`Gemini generation ended with finishReason=${diagnostics.finishReason} (model=${diagnostics.model || currentModel}, outputTextLength=${diagnostics.outputTextLength})`);
    }

    if (res.ok) {
      responseData = data;
      responseFinishReason = diagnostics.finishReason;
      const candidateText = getGeminiResponseText(data);
      replyText = candidateText ? candidateText.replace(/\n\n---\n使用モデル:.*$/s, "").trim() : "";
      responseModel = data?.modelVersion || currentModel;
      usageMetadata = data?.usageMetadata || usageMetadata;
      const inputTokens = usageMetadata?.promptTokenCount ?? usageMetadata?.inputTokenCount ?? 0;
      const outputTokens = usageMetadata?.candidatesTokenCount ?? usageMetadata?.outputTokenCount ?? 0;
      const totalTokens = usageMetadata?.totalTokenCount ?? (inputTokens + outputTokens);
      usageTracker.record({
        provider: "gemini",
        service: "gemini",
        operation: "generate",
        success: true,
        latencyMs: Date.now() - startedAt,
        inputTokens,
        outputTokens,
        totalTokens,
        metadata: { model: responseModel, finishReason: diagnostics.finishReason, outputTextLength: diagnostics.outputTextLength },
      });
      break;
    }

    lastErrorMsg = data?.error?.message || JSON.stringify(data ?? {});
    usageTracker.record({ provider: "gemini", service: "gemini", operation: "generate", success: false, latencyMs: Date.now() - startedAt, metadata: { model: currentModel, errorCode: "GEMINI_API_ERROR", status: res.status, retryable: isRetryableError(res, data) } });
    if (!isRetryableError(res, data) || index === modelCandidates.length - 1) { failed = true; break; }
    logger.warn(`Gemini error (status=${res.status}) on model=${currentModel}: ${lastErrorMsg}. Retrying with next model.`);
  }

  if (failed) {
    const error = new Error(lastErrorMsg || "Gemini API request failed");
    error.code = "GEMINI_API_ERROR";
    throw error;
  }

  return {
    text: replyText || "",
    toolCalls: getGeminiResponseToolCalls(responseData),
    finishReason: responseFinishReason,
    model: responseModel,
    usage: usageMetadata,
  };
}
