import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import {
  encryptMemoryContent,
  decryptMemoryContent,
  MEMORY_ENCRYPTION_VERSION,
} from "../src/services/memory/memoryCrypto.js";
import { validateMemoryCandidate } from "../src/services/memory/memoryPolicy.js";

process.env.SUPABASE_ENC_KEY ||= crypto.randomBytes(32).toString("base64");

test("memory encryption round-trips with workspace and record-bound AAD", () => {
  const scope = { workspaceId: "slack:T123", memoryId: crypto.randomUUID(), version: 1 };
  const encrypted = encryptMemoryContent("Use Node.js 20 for this project.", scope);
  assert.equal(encrypted.enc_version, MEMORY_ENCRYPTION_VERSION);
  assert.equal(decryptMemoryContent(encrypted, scope), "Use Node.js 20 for this project.");
});

test("memory ciphertext cannot be moved to another workspace or record", () => {
  const scope = { workspaceId: "slack:T123", memoryId: crypto.randomUUID(), version: 1 };
  const encrypted = encryptMemoryContent("Confidential project detail", scope);
  assert.throws(
    () => decryptMemoryContent(encrypted, { ...scope, workspaceId: "slack:T999" }),
    /Memory decryption failed/,
  );
  assert.throws(
    () => decryptMemoryContent(encrypted, { ...scope, memoryId: crypto.randomUUID() }),
    /Memory decryption failed/,
  );
});

test("memory encryption rejects unsupported versions and invalid scopes", () => {
  assert.throws(() => encryptMemoryContent("text", {
    workspaceId: "", memoryId: crypto.randomUUID(), version: 1,
  }), /workspaceId is required/);
  assert.throws(() => decryptMemoryContent({ enc_version: 99 }, {
    workspaceId: "w", memoryId: "m", version: 1,
  }), /Unsupported memory encryption version/);
});

test("memory candidate policy accepts valid durable memory candidates", () => {
  assert.deepEqual(validateMemoryCandidate({
    category: "decision",
    memory_key: "project.runtime.node",
    content: "The project targets Node.js 20.",
    confidence: 0.95,
    importance: 4,
  }), { valid: true, errors: [] });
});

test("memory candidate policy rejects secrets and invalid fields", () => {
  const result = validateMemoryCandidate({
    category: "fact",
    memory_key: "project.api",
    content: "api_key=super-secret-value",
    confidence: 1.2,
    importance: 9,
  });
  assert.equal(result.valid, false);
  assert.ok(result.errors.includes("content matches a sensitive-data pattern"));
  assert.ok(result.errors.includes("confidence must be between 0 and 1"));
  assert.ok(result.errors.includes("importance must be between 1 and 5"));
});
