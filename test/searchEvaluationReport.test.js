import test from "node:test";
import assert from "node:assert/strict";
import { serializeSearchEvaluationResults } from "../src/services/search/searchEvaluationReport.js";

function searchResult(index, metadata = {}, highlights = ["one", "two", "three"]) {
  return {
    source: { title: "Result " + index, url: "https://example.com/" + index },
    evidence: { highlights, snippet: "Snippet " + index },
    metadata,
  };
}

test("serializes every aggregated result, including results from later queries", () => {
  const results = Array.from({ length: 10 }, (_, index) => (
    searchResult(index, {
      queryIds: [index < 5 ? "q1" : "q2"],
      queryIntents: [index < 5 ? "first_intent" : "second_intent"],
    })
  ));

  const serialized = serializeSearchEvaluationResults(results);

  assert.equal(serialized.length, 10);
  assert.equal(serialized[4].queryIds[0], "q1");
  assert.equal(serialized[5].queryIds[0], "q2");
  assert.equal(serialized[9].queryIntents[0], "second_intent");
});

test("preserves multiple query attributions for a deduplicated result", () => {
  const serialized = serializeSearchEvaluationResults([
    searchResult(1, {
      queryIds: ["q1", "q2"],
      queryIntents: ["restaurants", "souvenirs"],
    }),
  ]);

  assert.deepEqual(serialized[0].queryIds, ["q1", "q2"]);
  assert.deepEqual(serialized[0].queryIntents, ["restaurants", "souvenirs"]);
});

test("defaults missing query attribution to empty arrays", () => {
  const serialized = serializeSearchEvaluationResults([
    searchResult(1),
    searchResult(2, { queryIds: null, queryIntents: "not-an-array" }),
  ]);

  assert.deepEqual(serialized[0].queryIds, []);
  assert.deepEqual(serialized[0].queryIntents, []);
  assert.deepEqual(serialized[1].queryIds, []);
  assert.deepEqual(serialized[1].queryIntents, []);
});

test("preserves existing fields and limits highlights to the first two", () => {
  const serialized = serializeSearchEvaluationResults([
    searchResult(7, { queryIds: ["q1"], queryIntents: ["research"] }),
  ]);

  assert.deepEqual(serialized[0], {
    title: "Result 7",
    url: "https://example.com/7",
    highlights: ["one", "two"],
    snippet: "Snippet 7",
    queryIds: ["q1"],
    queryIntents: ["research"],
  });
});

test("returns an empty array for empty input", () => {
  assert.deepEqual(serializeSearchEvaluationResults([]), []);
});

test("does not mutate the input results or attribution arrays", () => {
  const input = searchResult(1, {
    queryIds: ["q1"],
    queryIntents: ["research"],
  });
  const original = structuredClone(input);

  const serialized = serializeSearchEvaluationResults([input]);
  serialized[0].queryIds.push("q2");
  serialized[0].queryIntents.push("another_intent");

  assert.deepEqual(input, original);
});

test("rejects a non-array input", () => {
  assert.throws(
    () => serializeSearchEvaluationResults(null),
    { name: "TypeError", message: "results must be an array" },
  );
});
