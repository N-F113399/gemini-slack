import test from "node:test";
import assert from "node:assert/strict";
import { adaptContentToAiParts, adaptContentsToAiParts } from "../src/services/content/adapters/aiContentAdapter.js";
import { REPRESENTATION_TYPES } from "../src/services/content/contentTypes.js";
import { ContentError } from "../src/services/content/contentErrors.js";

test("adaptContentToAiParts converts text, structured, and supported binary representations", () => {
  assert.deepEqual(adaptContentToAiParts({
    id: "text-1",
    representations: [{ type: REPRESENTATION_TYPES.TEXT, text: "hello" }],
  }), [{ type: "text", text: "hello" }]);

  assert.deepEqual(adaptContentToAiParts({
    id: "table-1",
    representations: [{
      type: REPRESENTATION_TYPES.STRUCTURED,
      schema: { columns: ["name"] },
      rows: [{ name: "Ada" }],
    }],
  }), [{
    type: "text",
    text: JSON.stringify({ schema: { columns: ["name"] }, rows: [{ name: "Ada" }] }),
  }]);

  const data = Buffer.from("image");
  assert.deepEqual(adaptContentToAiParts({
    id: "image-1",
    representations: [{
      type: REPRESENTATION_TYPES.BINARY,
      mimeType: "image/png",
      data,
    }],
  }), [{ type: "binary", mimeType: "image/png", data }]);
});

test("adaptContentsToAiParts rejects invalid collections and unsupported representations", () => {
  assert.throws(() => adaptContentsToAiParts({}), /array/);
  assert.throws(
    () => adaptContentToAiParts({ id: "unsupported", representations: [] }),
    error => error instanceof ContentError,
  );
});
