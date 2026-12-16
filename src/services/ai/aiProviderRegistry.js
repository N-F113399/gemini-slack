import { validateAiProvider } from "./aiProvider.js";
import { createGeminiProvider } from "./providers/geminiProvider.js";

const providerFactories = new Map([
  ["gemini", createGeminiProvider],
]);

export function registerAiProvider(name, factory) {
  if (typeof name !== "string" || !name.trim()) {
    throw new TypeError("AI provider name must be a non-empty string");
  }
  if (typeof factory !== "function") {
    throw new TypeError("AI provider factory must be a function");
  }
  providerFactories.set(name.trim().toLowerCase(), factory);
}

export function createAiProvider(name, options = {}) {
  const normalizedName = String(name || "").trim().toLowerCase();
  const factory = providerFactories.get(normalizedName);
  if (!factory) {
    throw new Error(`Unsupported AI provider: ${normalizedName || "(empty)"}`);
  }
  return validateAiProvider(factory(options));
}

export function createConfiguredAiProvider(options = {}) {
  const providerName = process.env.AI_PROVIDER || "gemini";
  return createAiProvider(providerName, options);
}

