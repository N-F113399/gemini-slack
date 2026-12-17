import { validateMemoryCandidate } from "./memoryPolicy.js";

export const MEMORY_EXTRACTION_MIN_CONFIDENCE = 0.85;
export const MEMORY_EXTRACTION_MIN_IMPORTANCE = 3;

const DISALLOWED_PATTERNS = [
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/i,
  /\b(?:api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|password)\s*[:=]\s*\S+/i,
  /\b(?:password|passcode|secret|access token|api key)\b/i,
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/,
  /\bsk-[A-Za-z0-9_-]{20,}\b/,
  /\b\d{3}-\d{2}-\d{4}\b/,
  /\b(?:diagnosed with|medical condition|health condition|sexual orientation|religious belief|biometric data)\b/i,
  /(?:病気|診断|服薬|治療中|性的指向|信仰|宗教|生体情報)/,
];

const TRANSIENT_OR_UNCERTAIN_PATTERNS = [
  /\b(?:maybe|perhaps|possibly|might|could|not sure|I think)\b/i,
  /\b(?:today|tonight|tomorrow|right now|currently|this week)\b/i,
  /(?:かもしれない|たぶん|おそらく|と思う|気がする|今日|明日|今週|現在だけ)/,
];

function normalizeEvidenceText(value) {
  return value.normalize("NFKC").replace(/\s+/g, " ").trim().toLocaleLowerCase();
}

export function evaluateMemoryExtractionCandidate(candidate, userText, {
  minConfidence = MEMORY_EXTRACTION_MIN_CONFIDENCE,
  minImportance = MEMORY_EXTRACTION_MIN_IMPORTANCE,
} = {}) {
  if (/(?:don't remember|do not remember|don't save|do not save|don't share|do not share|覚えないで|記憶しないで|保存しないで|共有しないで)/i.test(userText)) {
    return { eligible: false, reason: "explicit_no_memory_request" };
  }
  if (candidate.intent === "ignore") return { eligible: false, reason: "model_ignored" };
  if (candidate.confidence < minConfidence) return { eligible: false, reason: "low_confidence" };
  if (candidate.importance < minImportance) return { eligible: false, reason: "low_importance" };

  const evidence = normalizeEvidenceText(candidate.evidence);
  const input = normalizeEvidenceText(userText);
  if (!evidence || !input.includes(evidence)) return { eligible: false, reason: "unsupported_evidence" };

  const combined = candidate.content;
  if (DISALLOWED_PATTERNS.some(pattern => pattern.test(combined))) {
    return { eligible: false, reason: "sensitive_content" };
  }
  if (TRANSIENT_OR_UNCERTAIN_PATTERNS.some(pattern => pattern.test(combined))) {
    return { eligible: false, reason: "transient_or_uncertain" };
  }
  if (/[?？]$/.test(combined.trim()) || /^(?:what|why|how|when|where|who|can|could|would|should|is|are|do|does)\b/i.test(combined.trim())) {
    return { eligible: false, reason: "not_a_statement" };
  }

  const policy = validateMemoryCandidate({
    category: candidate.category,
    memory_key: candidate.memory_key,
    content: candidate.content,
    confidence: candidate.confidence,
    importance: candidate.importance,
  });
  if (!policy.valid) return { eligible: false, reason: "memory_policy_rejected" };
  return { eligible: true, reason: "eligible" };
}
