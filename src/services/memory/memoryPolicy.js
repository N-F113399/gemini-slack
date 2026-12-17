export const MEMORY_CATEGORIES = Object.freeze([
  "fact",
  "preference",
  "decision",
  "project",
  "procedure",
]);

const MAX_CONTENT_LENGTH = 2000;
const MAX_KEY_LENGTH = 160;

const SECRET_PATTERNS = [
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/i,
  /\b(?:api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|password)\s*[:=]\s*\S+/i,
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/,
  /\bsk-[A-Za-z0-9_-]{20,}\b/,
];

export function validateMemoryCandidate(candidate = {}) {
  const errors = [];
  if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
    return { valid: false, errors: ["candidate must be an object"] };
  }
  if (!MEMORY_CATEGORIES.includes(candidate.category)) errors.push("invalid category");
  if (typeof candidate.memory_key !== "string"
    || !/^[a-z0-9][a-z0-9._:-]{0,159}$/.test(candidate.memory_key)
    || candidate.memory_key.length > MAX_KEY_LENGTH) {
    errors.push("invalid memory_key");
  }
  if (typeof candidate.content !== "string"
    || !candidate.content.trim()
    || candidate.content.length > MAX_CONTENT_LENGTH) {
    errors.push("invalid content");
  } else if (SECRET_PATTERNS.some(pattern => pattern.test(candidate.content))) {
    errors.push("content matches a sensitive-data pattern");
  }
  if (!Number.isFinite(candidate.confidence)
    || candidate.confidence < 0 || candidate.confidence > 1) {
    errors.push("confidence must be between 0 and 1");
  }
  if (!Number.isInteger(candidate.importance)
    || candidate.importance < 1 || candidate.importance > 5) {
    errors.push("importance must be between 1 and 5");
  }
  return { valid: errors.length === 0, errors };
}
