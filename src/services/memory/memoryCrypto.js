import crypto from "node:crypto";
import { getEncryptionKey } from "../../utils/crypto.js";

const ENC_VERSION = 1;

function buildMemoryAad({ workspaceId, memoryId, version }) {
  if (typeof workspaceId !== "string" || !workspaceId.trim()) {
    throw new TypeError("workspaceId is required");
  }
  if (typeof memoryId !== "string" || !memoryId.trim()) {
    throw new TypeError("memoryId is required");
  }
  if (!Number.isInteger(version) || version < 1) {
    throw new TypeError("version must be a positive integer");
  }
  return `memory:v${ENC_VERSION}:${workspaceId}:${memoryId}:${version}`;
}

export function encryptMemoryContent(content, scope) {
  if (typeof content !== "string" || !content.trim()) {
    throw new TypeError("Memory content must be a non-empty string");
  }
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", getEncryptionKey(), iv, {
    authTagLength: 16,
  });
  cipher.setAAD(Buffer.from(buildMemoryAad(scope), "utf8"));
  const ciphertext = Buffer.concat([
    cipher.update(content, "utf8"),
    cipher.final(),
  ]);
  return Object.freeze({
    content_cipher: ciphertext.toString("base64"),
    iv: iv.toString("base64"),
    auth_tag: cipher.getAuthTag().toString("base64"),
    enc_version: ENC_VERSION,
  });
}

export function decryptMemoryContent(record, scope) {
  if (!record || record.enc_version !== ENC_VERSION) {
    throw new Error("Unsupported memory encryption version");
  }
  try {
    const decipher = crypto.createDecipheriv(
      "aes-256-gcm",
      getEncryptionKey(),
      Buffer.from(record.iv, "base64"),
      { authTagLength: 16 },
    );
    decipher.setAAD(Buffer.from(buildMemoryAad(scope), "utf8"));
    decipher.setAuthTag(Buffer.from(record.auth_tag, "base64"));
    const plaintext = Buffer.concat([
      decipher.update(Buffer.from(record.content_cipher, "base64")),
      decipher.final(),
    ]);
    return plaintext.toString("utf8");
  } catch {
    // Never log ciphertext, plaintext, key material, or low-level crypto errors.
    throw new Error("Memory decryption failed");
  }
}

export const MEMORY_ENCRYPTION_VERSION = ENC_VERSION;
