import { REPRESENTATION_TYPES } from "../contentTypes.js";
import { CONTENT_ERROR_CODES, ContentError } from "../contentErrors.js";

const DIRECT_BINARY_MIME_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/heic",
  "image/heif",
  "application/pdf",
]);

function selectAiRepresentation(content) {
  const representations = content?.representations || [];
  const structured = representations.find(
    representation => representation.type === REPRESENTATION_TYPES.STRUCTURED && representation.rows,
  );
  if (structured) {
    return { type: "text", text: JSON.stringify({ schema: structured.schema, rows: structured.rows }) };
  }

  const text = representations.find(
    representation => representation.type === REPRESENTATION_TYPES.TEXT && typeof representation.text === "string",
  );
  if (text) return { type: "text", text: text.text };

  const binary = representations.find(
    representation => representation.type === REPRESENTATION_TYPES.BINARY
      && representation.data
      && DIRECT_BINARY_MIME_TYPES.has((representation.mimeType || "").toLowerCase()),
  );
  if (binary) {
    return {
      type: "binary",
      mimeType: binary.mimeType,
      data: binary.data,
    };
  }
  return null;
}

export function adaptContentToAiParts(content) {
  const part = selectAiRepresentation(content);
  if (!part) {
    throw new ContentError(
      CONTENT_ERROR_CODES.UNSUPPORTED_REPRESENTATION,
      `No supported AI representation found for content ${content?.id || "unknown"}`,
    );
  }
  return [part];
}

export function adaptContentsToAiParts(contents = []) {
  if (!Array.isArray(contents)) throw new TypeError("contents must be an array");
  return contents.flatMap(adaptContentToAiParts);
}
