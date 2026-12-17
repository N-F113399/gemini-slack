import { MEMORY_CATEGORIES } from "./memoryPolicy.js";

export const MEMORY_EXTRACTION_LIMITS = Object.freeze({
  maxCandidates: 5,
  maxInputChars: 20000,
  maxKeyChars: 80,
  maxContentChars: 500,
  maxEvidenceChars: 240,
});

const INTENTS = new Set(["new", "possible_update", "ignore"]);

export function parseMemoryExtractionResponse(content) {
  if (typeof content !== "string" || !content.trim()) {
    throw new TypeError("Memory extraction response must be non-empty JSON text");
  }

  let parsed;
  try {
    parsed = JSON.parse(content);
  } catch {
    throw new TypeError("Memory extraction response is not valid JSON");
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)
    || Object.keys(parsed).some(key => key !== "candidates")
    || !Array.isArray(parsed.candidates)
    || parsed.candidates.length > MEMORY_EXTRACTION_LIMITS.maxCandidates) {
    throw new TypeError("Memory extraction response has an invalid top-level shape");
  }

  const candidates = [];
  for (const candidate of parsed.candidates) {
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) continue;
    const allowedKeys = ["category", "memory_key", "content", "confidence", "importance", "evidence", "intent"];
    if (Object.keys(candidate).some(key => !allowedKeys.includes(key))) continue;
    if (!MEMORY_CATEGORIES.includes(candidate.category)) continue;
    if (typeof candidate.memory_key !== "string"
      || !/^[a-z0-9][a-z0-9._:-]{0,79}$/.test(candidate.memory_key)
      || candidate.memory_key.length > MEMORY_EXTRACTION_LIMITS.maxKeyChars) continue;
    if (typeof candidate.content !== "string" || !candidate.content.trim()
      || candidate.content.length > MEMORY_EXTRACTION_LIMITS.maxContentChars) continue;
    if (!Number.isFinite(candidate.confidence) || candidate.confidence < 0 || candidate.confidence > 1) continue;
    if (!Number.isInteger(candidate.importance) || candidate.importance < 1 || candidate.importance > 5) continue;
    if (typeof candidate.evidence !== "string" || !candidate.evidence.trim()
      || candidate.evidence.length > MEMORY_EXTRACTION_LIMITS.maxEvidenceChars) continue;
    if (!INTENTS.has(candidate.intent)) continue;
    candidates.push({
      category: candidate.category,
      memory_key: candidate.memory_key,
      content: candidate.content.trim(),
      confidence: candidate.confidence,
      importance: candidate.importance,
      evidence: candidate.evidence.trim(),
      intent: candidate.intent,
    });
  }
  return candidates;
}
