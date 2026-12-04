import test from "node:test";
import assert from "node:assert/strict";
import { serializeSearchResults } from "../src/services/search/searchEvaluationReport.js";

function searchResult({ index, queryIds = ["q1"], queryIntents = ["first_intent"], highlights = ["one", "two", "three"] }) {
  return {
    source: { title: "Result " + index, url: "https://example.com/" + index },
    evidence: { highlights, snippet: "Snippet " + index },
    metadata: { queryIds, queryIntents },
  };
}

test("serializes every aggregated result, including results from later queries", () => {
  const results = Array.from({ length: 10 }, (_, index) => searchResult({
    index,
    queryIds: index < 5 ? ["q1"] : ["q2"],
    queryIntents: index < 5 ? ["first_intent"] : ["second_intent"],
  }));

  const serialized = serializeSearchResults(results);

  assert.equal(serialized.length, 10);
  assert.equal(serialized[9].title, "Result 9");
  assert.deepEqual(serialized[9].queryIds, ["q2"]);
  assert.deepEqual(serialized[9].queryIntents, ["second_intent"]);
});

test("preserves multiple query attributions and limits highlights to two", () => {
  const serialized = serializeSearchResults([
    searchResult({
      index: 1,
      queryIds: ["q1", "q2"],
      queryIntents: ["food", "souvenirs"],
    }),
  ]);

  assert.deepEqual(serialized[0].queryIds, ["q1", "q2"]);
  assert.deepEqual(serialized[0].queryIntents, ["food", "souvenirs"]);
  assert.deepEqual(serialized[0].highlights, ["one", "two"]);
});

test("defaults missing attribution metadata to empty arrays", () => {
  const result = searchResult({ index: 1 });
  delete result.metadata;

  const [serialized] = serializeSearchResults([result]);

  assert.deepEqual(serialized.queryIds, []);
  assert.deepEqual(serialized.queryIntents, []);
});

test("preserves report fields and does not mutate input results", () => {
  const result = searchResult({ index: 1 });
  const original = structuredClone(result);

  const [serialized] = serializeSearchResults([result]);

  assert.equal(serialized.title, "Result 1");
  assert.equal(serialized.url, "https://example.com/1");
  assert.equal(serialized.snippet, "Snippet 1");
  assert.deepEqual(result, original);
});

test("returns an empty array for empty input", () => {
  assert.deepEqual(serializeSearchResults([]), []);
});
