import crypto from "node:crypto";
import { getEncryptionKey } from "../../utils/crypto.js";

const SEARCH_KEY_INFO = Buffer.from("shared-memory-search:v1", "utf8");
const ENGLISH_STOP_WORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "by", "for", "from",
  "in", "is", "it", "of", "on", "or", "that", "the", "this", "to",
  "was", "were", "with", "you", "your", "i", "we", "our",
]);
const MAX_MEMORY_TOKENS = 96;
const MAX_QUERY_TOKENS = 64;

function getSearchKey() {
  return Buffer.from(crypto.hkdfSync(
    "sha256",
    getEncryptionKey(),
    Buffer.from("shared-memory-search-salt:v1", "utf8"),
    SEARCH_KEY_INFO,
    32,
  ));
}

function tokenize(text, maxTokens) {
  if (typeof text !== "string") return [];
  const normalized = text.normalize("NFKC").toLocaleLowerCase("und");
  const tokens = new Set();

  for (const match of normalized.matchAll(/[a-z0-9][a-z0-9._+-]{1,}/g)) {
    const token = match[0];
    if (!ENGLISH_STOP_WORDS.has(token)) tokens.add(token);
    if (tokens.size >= maxTokens) break;
  }

  if (tokens.size < maxTokens) {
    for (const match of normalized.matchAll(/[\u3040-\u30ff\u3400-\u9fff]+/g)) {
      const segment = match[0];
      if (segment.length === 1) tokens.add(segment);
      else {
        for (let i = 0; i < segment.length - 1 && tokens.size < maxTokens; i += 1) {
          tokens.add(segment.slice(i, i + 2));
        }
      }
      if (tokens.size >= maxTokens) break;
    }
  }
  return [...tokens].slice(0, maxTokens);
}

function digestToken(token, key) {
  return crypto.createHmac("sha256", key).update(token, "utf8").digest("hex");
}

export function tokenizeMemoryText(text, { query = false } = {}) {
  return tokenize(text, query ? MAX_QUERY_TOKENS : MAX_MEMORY_TOKENS);
}

export function createMemorySearchDigests(text, options = {}) {
  const key = getSearchKey();
  return tokenizeMemoryText(text, options).map(token => digestToken(token, key));
}

export function scoreMemoryTextOverlap(queryText, memoryText) {
  const queryTokens = new Set(tokenizeMemoryText(queryText, { query: true }));
  if (queryTokens.size === 0) return 0;
  const memoryTokens = new Set(tokenizeMemoryText(memoryText));
  let overlap = 0;
  for (const token of queryTokens) if (memoryTokens.has(token)) overlap += 1;
  return overlap;
}

export const MEMORY_SEARCH_LIMITS = Object.freeze({
  maxMemoryTokens: MAX_MEMORY_TOKENS,
  maxQueryTokens: MAX_QUERY_TOKENS,
});
