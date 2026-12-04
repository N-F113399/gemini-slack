import test from "node:test";
import assert from "node:assert/strict";
import {
  isKnownSearchEvaluationCase,
  isSearchEvaluationAuthorized,
} from "../src/routes/searchQualityEvaluation.js";

test("search evaluation endpoint requires the configured bearer token", () => {
  assert.equal(isSearchEvaluationAuthorized("Bearer secret-token", "secret-token"), true);
  assert.equal(isSearchEvaluationAuthorized("Bearer wrong-token", "secret-token"), false);
  assert.equal(isSearchEvaluationAuthorized("secret-token", "secret-token"), false);
  assert.equal(isSearchEvaluationAuthorized("Bearer secret-token", ""), false);
  assert.equal(isSearchEvaluationAuthorized(undefined, "secret-token"), false);
});

test("search evaluation endpoint only accepts known benchmark case IDs", () => {
  assert.equal(isKnownSearchEvaluationCase("ja-local-barber"), true);
  assert.equal(isKnownSearchEvaluationCase("ja-bangkok-trip"), true);
  assert.equal(isKnownSearchEvaluationCase("../index.js"), false);
  assert.equal(isKnownSearchEvaluationCase("unknown"), false);
});
