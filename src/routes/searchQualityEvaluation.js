import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import express from "express";
import { SEARCH_QUERY_EVALUATION_CASES } from "../../test/fixtures/searchQueryEvaluationCases.js";

const execFileAsync = promisify(execFile);
const ROUTE_TIMEOUT_MS = 25000;
const MAX_BUFFER_BYTES = 2 * 1024 * 1024;
let evaluationRunning = false;

export function isSearchEvaluationAuthorized(authorization, expectedToken) {
  if (!expectedToken || typeof authorization !== "string") return false;
  const expected = Buffer.from(`Bearer ${expectedToken}`, "utf8");
  const actual = Buffer.from(authorization, "utf8");
  if (expected.length !== actual.length) return false;
  return crypto.timingSafeEqual(actual, expected);
}

export function isKnownSearchEvaluationCase(caseId) {
  return SEARCH_QUERY_EVALUATION_CASES.some(testCase => testCase.id === caseId);
}

export function createSearchQualityEvaluationRouter({
  runCase = async (caseId) => {
    const { stdout } = await execFileAsync(
      process.execPath,
      ["scripts/evaluateSearchQueryQuality.js", "--compare-baseline", `--case-id=${caseId}`],
      {
        cwd: process.cwd(),
        env: { ...process.env, LOG_LEVEL: "silent" },
        timeout: ROUTE_TIMEOUT_MS,
        maxBuffer: MAX_BUFFER_BYTES,
        windowsHide: true,
      },
    );
    return JSON.parse(stdout);
  },
} = {}) {
  const router = express.Router();

  router.post("/:caseId", async (req, res) => {
    const expectedToken = process.env.SEARCH_EVALUATION_TOKEN;
    if (!isSearchEvaluationAuthorized(req.headers.authorization, expectedToken)) {
      return res.status(401).json({ error: "Unauthorized" });
    }

    const { caseId } = req.params;
    if (!isKnownSearchEvaluationCase(caseId)) {
      return res.status(404).json({ error: "Unknown evaluation case" });
    }

    if (evaluationRunning) {
      return res.status(409).json({ error: "An evaluation is already running" });
    }

    evaluationRunning = true;
    try {
      const report = await runCase(caseId);
      return res.status(200).json(report);
    } catch (error) {
      const timedOut = error?.killed || error?.code === "ETIMEDOUT";
      return res.status(timedOut ? 504 : 502).json({
        error: timedOut ? "Evaluation timed out" : "Evaluation failed",
      });
    } finally {
      evaluationRunning = false;
    }
  });

  return router;
}

export default createSearchQualityEvaluationRouter();
