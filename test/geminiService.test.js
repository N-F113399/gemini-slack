import test from "node:test";
import assert from "node:assert/strict";
import { getGeminiResponseToolCalls } from "../src/services/gemini/geminiService.js";

test("getGeminiResponseToolCalls extracts normalized function calls", () => {
  assert.deepEqual(getGeminiResponseToolCalls({
    candidates: [{
      content: {
        parts: [
          { text: "I will look that up." },
          { functionCall: { name: "github__get_issue", args: { number: 42 } }, thoughtSignature: "gemini-signature" },
          { functionCall: { name: "calendar__list_events" } },
          { inlineData: { mimeType: "image/png", data: "..." } },
        ],
      },
    }],
  }), [
    { id: null, name: "github__get_issue", arguments: { number: 42 }, providerMetadata: { thoughtSignature: "gemini-signature" } },
    { id: null, name: "calendar__list_events", arguments: {} },
  ]);
});
