import assert from "node:assert/strict";
import { test } from "node:test";

import type { RollupCheck } from "../../plugins/contracts/code-host-rows/answer-shapes.types.ts";
import { gateReviewJudge } from "./gate-modules.ts";
import { loadReviewerGate } from "./reviewer-port.ts";
import type { CheckRunStub } from "./reviewer-port.types.ts";

const GREEN = [{ name: "gate", status: "COMPLETED", conclusion: "SUCCESS" }];

test("A11-160: the gate judges a pull request for the code host plugin: the fields the reviewer reads by, who is the org's own, and whether the checks settled, as the gate decides each", async () => {
  await loadReviewerGate();
  const judge = gateReviewJudge();
  assert.equal(judge.fields, "headRefOid,reviews,author,isCrossRepository,isDraft,statusCheckRollup,body", "the fields the gate's own reader asks for");
  assert.equal(judge.trustOf({ isCrossRepository: true, author: { login: "worker-bot" } }), "outside", "a fork is outside whoever its author is");
  assert.equal(judge.trustOf({ isCrossRepository: false, author: { login: "a-stranger-nobody-declared" } }), "outside", "an author the host does not declare is outside");
  assert.equal(judge.trustOf({ isCrossRepository: false, author: { login: "dependabot[bot]" } }), "inside", "a login the gate trusts by name is inside");
  assert.equal(judge.settledOf({ statusCheckRollup: GREEN }, null), true);
  assert.equal(judge.settledOf({ statusCheckRollup: [{ name: "gate", status: "IN_PROGRESS" }] }, null), false, "a pending check has not settled");
  assert.equal(judge.settledOf({ statusCheckRollup: [] }, null), false, "no check at all is not settled green");
});

const checkRun = (check: CheckRunStub) =>
  ({ name: check.name, status: check.conclusion === null ? "IN_PROGRESS" : "COMPLETED", startedAt: `2026-10-27T02:${check.minute}:00Z`, ...(check.conclusion !== null && { conclusion: check.conclusion, completedAt: `2026-10-27T02:${check.minute}:30Z` }), detailsUrl: `https://github.com/o/r/actions/runs/${check.runId}/job/1` });

test("A11-340: a cancelled run of a check is a duplicate while the check has another run, and decides nothing then; a check with only cancelled runs, or another run still going or red, is not settled", async () => {
  await loadReviewerGate();
  const judge = gateReviewJudge();
  const settled = (...rollup: RollupCheck[]) => judge.settledOf({ statusCheckRollup: rollup }, null);
  assert.equal(settled(checkRun({ name: "gate", conclusion: "SUCCESS", runId: 200, minute: 26 }), checkRun({ name: "gate", conclusion: "CANCELLED", runId: 201, minute: 27 })), true, "a cancelled duplicate that is newer by run id and by time");
  assert.equal(settled(checkRun({ name: "gate", conclusion: "CANCELLED", runId: 201, minute: 27 }), checkRun({ name: "gate", conclusion: "SUCCESS", runId: 200, minute: 26 })), true, "whatever the order the rollup lists them in");
  assert.equal(settled(checkRun({ name: "gate", conclusion: "SUCCESS", runId: 200, minute: 26 }), checkRun({ name: "gate", conclusion: "CANCELLED", runId: 199, minute: 27 })), true, "and one from the superseded push");
  assert.equal(settled(checkRun({ name: "gate", conclusion: "CANCELLED", runId: 201, minute: 27 })), false, "a check whose only run was cancelled has not passed");
  assert.equal(settled(checkRun({ name: "gate", conclusion: "CANCELLED", runId: 199, minute: 25 }), checkRun({ name: "gate", conclusion: null, runId: 200, minute: 26 })), false, "the run that replaced the cancelled one is still going");
  assert.equal(settled(checkRun({ name: "gate", conclusion: "CANCELLED", runId: 199, minute: 25 }), checkRun({ name: "gate", conclusion: "FAILURE", runId: 200, minute: 26 })), false, "or it failed");
  assert.equal(settled(checkRun({ name: "gate", conclusion: "SUCCESS", runId: 200, minute: 26 }), checkRun({ name: "python", conclusion: "CANCELLED", runId: 201, minute: 27 })), false, "a cancelled run of one check is no pass for another");
  assert.equal(settled(checkRun({ name: "gate", conclusion: "CANCELLED", runId: 201, minute: 27 }), { context: "gate", state: "SUCCESS" }), false, "a commit status is known by its context, and is no other run of a check run's name");
  assert.equal(judge.settledOf({ statusCheckRollup: [checkRun({ name: "gate", conclusion: "SUCCESS", runId: 200, minute: 26 }), checkRun({ name: "gate", conclusion: "CANCELLED", runId: 201, minute: 27 }), checkRun({ name: "python", conclusion: "CANCELLED", runId: 202, minute: 27 })] }, ["gate"]), true, "only the required checks count, with the duplicate set aside");
});
