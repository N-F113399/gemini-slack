import test from "node:test";
import assert from "node:assert/strict";
import { verifySlackWorkspaceAdmin } from "../src/services/memory/slackUserAuthorization.js";

function createFetch(user, { ok = true } = {}) {
  return async (url, options) => {
    assert.equal(url, "https://slack.com/api/users.info");
    assert.equal(options.headers["Content-Type"], "application/json; charset=utf-8");
    assert.deepEqual(JSON.parse(options.body), { user: "U123" });
    return { json: async () => ({ ok, user }) };
  };
}

test("Slack workspace owner is authorized after live identity verification", async () => {
  const result = await verifySlackWorkspaceAdmin({
    userId: "U123",
    teamId: "T123",
    fetchImpl: createFetch({ id: "U123", team_id: "T123", is_owner: true }),
  });
  assert.deepEqual(result, { authorized: true, actorRef: "slack:U123" });
});

test("Slack admin verification rejects a user from another workspace", async () => {
  const result = await verifySlackWorkspaceAdmin({
    userId: "U123",
    teamId: "T123",
    fetchImpl: createFetch({ id: "U123", team_id: "T999", is_admin: true }),
  });
  assert.equal(result.authorized, false);
  assert.equal(result.reason, "identity_mismatch");
});

test("Slack admin verification rejects guests even when admin flags are present", async () => {
  const result = await verifySlackWorkspaceAdmin({
    userId: "U123",
    teamId: "T123",
    fetchImpl: createFetch({
      id: "U123", team_id: "T123", is_admin: true,
      is_restricted: true,
    }),
  });
  assert.equal(result.authorized, false);
  assert.equal(result.reason, "ineligible_account");
});

test("Slack admin verification fails closed when users.info fails", async () => {
  const result = await verifySlackWorkspaceAdmin({
    userId: "U123",
    teamId: "T123",
    fetchImpl: createFetch(null, { ok: false }),
  });
  assert.equal(result.authorized, false);
});

test("Slack admin verification rejects Slack Connect stranger accounts", async () => {
  const result = await verifySlackWorkspaceAdmin({
    userId: "U123",
    teamId: "T123",
    fetchImpl: createFetch({ id: "U123", team_id: "T123", is_admin: true, is_stranger: true }),
  });
  assert.equal(result.authorized, false);
  assert.equal(result.reason, "ineligible_account");
});
