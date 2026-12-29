import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeReviewer } from "../../plugins/fakes/reviewer.ts";
import type { Hold } from "../merge-holds/decide.types.ts";
import { mergeHoldsPath, readHolds, writeHolds } from "../merge-holds/store.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { loadReviewerGate, REVIEWER_LOGIN } from "../reviewer-port/reviewer-port.ts";
import type { World } from "./held-review-checks.types.ts";

const REPO = "a11ign/a11ign";
const FIRST = "a1a1a1a1a1a1";
const SECOND = "b2b2b2b2b2b2";
const NOW = Date.parse("2026-12-25T02:00:00Z");
const CODE_RUN = 500;
const EDIT_RUN = 550;
const META_RUN = 600;
const jobOf = (run: number, job = 51): string => `https://github.com/${REPO}/actions/runs/${run}/job/${job}`;
const stamped = (lines: string[]): string => lines.map((line, at) => `2026-12-25T01:00:0${at}.1234567Z ${line}`).join("\n");
const refusalLog = (...reasons: string[]): string => stamped(["REFUSING to auto-arm #5827:", ...reasons, "##[error]Process completed with exit code 2."]);
const BOARD_REASON = "- #5827 IS HELD by board, so it must not merge.";
const APPROVAL_REASON = `- APPROVAL DOES NOT COVER THE HEAD: approved by ${REVIEWER_LOGIN} at ${FIRST}; the head is ${SECOND}.`;
const HELD_LOG = refusalLog(BOARD_REASON, "  A hold is a decision somebody made by hand.");

const check = (name: string, conclusion: string, run = CODE_RUN) => ({ name, status: conclusion === "" ? "IN_PROGRESS" : "COMPLETED", conclusion, detailsUrl: jobOf(run, name === "gate" ? 52 : 51),
  startedAt: run === META_RUN ? "2026-12-25T01:20:00Z" : "2026-12-25T01:14:00Z", completedAt: conclusion === "" ? "0001-01-01T00:00:00Z" : "2026-12-25T01:30:00Z" });
const PASSED = [check("rulesFitness", "SUCCESS"), check("guardSweep", "SUCCESS")];
const FAILED = [check("deliberateRefusals", "FAILURE"), check("gate", "FAILURE"), ...PASSED];
const RUNNING = [check("deliberateRefusals", ""), ...PASSED];
const CANCELLED = [check("deliberateRefusals", "CANCELLED"), check("gate", "CANCELLED"), ...PASSED];
/** #5827 as it was: a cancelled code run whose other jobs passed, and a newer run that skips the heavy jobs, whose refusal job still waits and whose `gate` GitHub has not made. */
const AS_SEEN = [...CANCELLED, check("rulesFitness", "SKIPPED", META_RUN), check("guardSweep", "SKIPPED", META_RUN), check("deliberateRefusals", "", META_RUN)];
/** a11ign#5842 as it was: the code run and the last run of an edit both wait, and an edit's run between them was cancelled, with jobs the code run had passed or skipped and the last run skips. */
const EDITED_TWICE = [...RUNNING, check("changeset", "SKIPPED"), ...["deliberateRefusals", "gate", "guardSweep", "changeset"].map((name) => check(name, "CANCELLED", EDIT_RUN)), check("guardSweep", "SKIPPED", META_RUN),
  check("changeset", "SKIPPED", META_RUN), check("deliberateRefusals", "", META_RUN)];
const BOTH_FAILED = [...FAILED, check("deliberateRefusals", "FAILURE", META_RUN)];

const BOARD_HOLD: Hold = { key: "A11-955", since: NOW, review: { head: FIRST, by: REVIEWER_LOGIN } };
const review = (state: string, commit: string, at: number) => ({ author: REVIEWER_LOGIN, state, commit, at });
const SENT_BACK = [review("CHANGES_REQUESTED", FIRST, 1)];
const APPROVED = [...SENT_BACK, review("APPROVED", SECOND, 2)];


/** The reviewers the early pass, the full sweep and `review` each start over a world of `options`, each in a world of its own. */
async function startedByEach(options: World) {
  const early = await world(options);
  await early.pool.startGreenReviewers();
  const sweep = await world(options);
  await sweep.pool.reviewNewHeads();
  const byHand = await world(options);
  await reviewRefusedUnlessSettled(byHand);
  return [early, sweep, byHand].map((run) => run.reviewer.started.length);
}

/**
 * A review by hand of the pull request, which may be refused while its checks have not settled green.
 * @param run The board the review is asked of.
 */
async function reviewRefusedUnlessSettled(run: Awaited<ReturnType<typeof world>>) {
  try {
    await run.pool.review(run.url, { restart: false });
  } catch (error) {
    assert.match((error as Error).message, /have not settled green/);
  }
}

/** The pool over pull request #1 of `REPO`, sent back at {@link FIRST}, whose head is {@link SECOND} with the checks `rollup`, of which `required` names those the branch requires. By default the board's review `hold` is recorded and `labels` names it.
 * `log` is each refusal job's log ("unreadable": it cannot be read), `checksCut` why the check list is cut, `unrequiredRed` the failed checks not required, and `record` overwrites the file of holds. */
async function world({ rollup = RUNNING, log = HELD_LOG, labels = ["hold:board"], hold = BOARD_HOLD, checksCut, unrequiredRed, record, required = ["gate"] }: World = {}) {
  await loadReviewerGate();
  const fixture = poolFixture({ keys: ["NBF-1"], tickets: { reviewer: "atomic", drafts: false }, now: () => NOW });
  const host = createFakeCodeHost("worker-bot");
  if (log !== "unreadable") for (const run of [CODE_RUN, META_RUN]) host.checksAndClaims.logs.set(jobOf(run), log);
  const view = { statusCheckRollup: rollup, requiredChecks: required, ...(labels !== "unnamed" && { labels }), ...(checksCut !== undefined && { checksCut }) };
  const { url } = host.seedPull(REPO, 1, { head: SECOND, settled: false, trust: "inside", reviews: SENT_BACK, view, ...(unrequiredRed !== undefined && { unrequiredRed }) });
  const reviewer = createFakeReviewer();
  await reviewer.load();
  const pool = fixture.restart({ codeHost: host, reviewer });
  const { stateDir: stateDirectory } = fixture.settings;
  writeHolds(stateDirectory, hold === "none" ? {} : { [url]: hold });
  if (record !== undefined) writeFileSync(mergeHoldsPath(stateDirectory), record);
  const pull = present(host.pullAt(url), "the pull request at the url");
  const approve = (): void => {
    pull.reviews = APPROVED;
    pull.view = { ...pull.view, labels: [] };
    writeHolds(stateDirectory, {});
  };
  return { host, reviewer, pool, pull, url, stateDir: stateDirectory, approve, reruns: () => host.checksAndClaims.reruns };
}

const STARTS: readonly (readonly [string, World])[] = [
  ["a running deliberateRefusals and no gate", {}],
  ["a failed deliberateRefusals refusing for the board's hold, and a failed gate", { rollup: FAILED }],
  ["a failed one refusing for the hold and for approval coverage", { rollup: FAILED, log: refusalLog(BOARD_REASON, APPROVAL_REASON) }],
  ["a cancelled deliberateRefusals and gate", { rollup: CANCELLED }],
  ["a running deliberateRefusals whose log cannot be read", { log: "unreadable" }],
  ["a cancelled code run and a meta run still waiting, as #5827 was", { rollup: AS_SEEN }],
  ["an edit's run cancelled between a code run that passed and a run that skips the same jobs, as a11ign#5842 was", { rollup: EDITED_TWICE }],
  ["a red check the branch does not require, of another workflow", { rollup: [...RUNNING, check("advisory", "FAILURE", 900)], unrequiredRed: ["advisory"] }],
];

const NOT_STARTING_CASES: readonly (readonly [string, World])[] = [
  ["another required check failed", { rollup: [...RUNNING, check("gate", "FAILURE"), check("ts", "FAILURE")] }],
  ["an unrequired job of the same workflow run failed", { rollup: [...RUNNING, check("ts", "FAILURE")], unrequiredRed: ["ts"] }],
  ["a job that failed in the code run and is skipped in the meta run", { rollup: [...AS_SEEN.filter((each) => each.name !== "guardSweep"), check("guardSweep", "FAILURE"), check("guardSweep", "SKIPPED", META_RUN)] }],
  ["a job cancelled in the code run and skipped in the meta run, so that it never answered", { rollup: [...RUNNING, check("ts", "CANCELLED"), check("ts", "SKIPPED", META_RUN)] }],
  ["a job that failed in the code run and was cancelled in an edit's run", { rollup: [...RUNNING, check("ts", "FAILURE"), check("ts", "CANCELLED", EDIT_RUN)] }],
  ["another check still running", { rollup: [...RUNNING, check("ts", "")] }],
  ["a commit status still pending", { rollup: [...RUNNING, { context: "ci/other", state: "PENDING" }] }],
  ["another required check that has not reported", { required: ["gate", "ts"] }],
  ["a second hold label", { labels: ["hold:board", "hold:chairman"] }],
  ["no hold label", { labels: [] }],
  ["a person's hold beside the review's", { hold: { ...BOARD_HOLD, person: {} as Hold["person"] } }],
  ["a hold with no review record", { hold: { key: "A11-955", since: NOW } }],
  ["no record", { hold: "none" }],
  ["a record that cannot be read", { record: "{" }],
  ["a host that names no labels", { labels: "unnamed" }],
  ["a cut check list", { checksCut: "the check list could not be read whole: HTTP 502" }],
  ["a log that names another holder too", { rollup: FAILED, log: refusalLog("- #5827 IS HELD by board, hold:chairman, so it must not merge.") }],
  ["a log with another reason", { rollup: FAILED, log: refusalLog(BOARD_REASON, "- GITHUB'S HEAD IS NOT THE BRANCH TIP: recorded b2b2, real tip c3c3.") }],
  ["a log that cannot be read", { rollup: FAILED, log: "unreadable" }],
];

test("HEY-404: under an ask's hold the reviewer starts too, and under a person's hold beside it it does not", async () => {
  const hold: Hold = { key: "A11-955", since: NOW, forPerson: true, ask: { text: "run it", at: NOW } };
  assert.deepEqual(await startedByEach({ hold }), [1, 1, 1]);
  assert.deepEqual(await startedByEach({ hold: { ...hold, person: {} as Hold["person"] } }), [0, 0, 0]);
});

test("HEY-391: under the board's own review hold, a head whose deliberateRefusals is running, failed or cancelled gets its reviewer from the early pass, the full sweep and review", async () => {
  for (const [why, options] of STARTS) assert.deepEqual(await startedByEach(options), [1, 1, 1], why);
});

test("HEY-391: another check not green, a second hold, a person's hold, or a hold with no review record starts no reviewer", async () => {
  for (const [why, options] of NOT_STARTING_CASES) assert.deepEqual(await startedByEach(options), [0, 0, 0], why);
});

test("HEY-391: the reviewer started under the hold is told its head's checks wait for its review", async () => {
  const run = await world();
  await run.pool.startGreenReviewers();
  assert.equal(run.reviewer.briefs[0]?.approvalOnlyRed, true);
});

test("HEY-391: after the approval, once the hold is gone, a deliberateRefusals that failed for the hold is rerun once, and not again", async () => {
  const run = await world({ rollup: FAILED });
  await run.pool.reviewNewHeads();
  run.approve();
  await run.pool.reviewNewHeads();
  assert.deepEqual(run.reruns(), [[jobOf(CODE_RUN)]]);
  await run.pool.reviewNewHeads();
  await run.pool.startGreenReviewers();
  assert.equal(run.reruns().length, 1);
});

test("HEY-391: nothing is rerun while a hold is on the record or the pull request, and the ask still comes after", async () => {
  const run = await world({ rollup: FAILED });
  run.approve();
  run.pull.view = { ...run.pull.view, labels: ["hold:board"] };
  await run.pool.reviewNewHeads();
  run.pull.view = { ...run.pull.view, labels: [] };
  writeHolds(run.stateDir, { [run.url]: { ...BOARD_HOLD, byHand: { who: null, at: "2026-12-25T01:00:00Z" } } });
  await run.pool.reviewNewHeads();
  assert.deepEqual(run.reruns(), []);
  writeHolds(run.stateDir, {});
  await run.pool.reviewNewHeads();
  assert.equal(run.reruns().length, 1);
});

/** The reruns asked for after two looks at an approved, unheld head of a world of `options`. */
async function rerunsAfterApproval(options: World) {
  const run = await world(options);
  run.approve();
  await run.pool.reviewNewHeads();
  await run.pool.reviewNewHeads();
  return run.reruns();
}

test("HEY-391: a deliberateRefusals still running, and one refused for another reason are not rerun", async () => {
  assert.deepEqual(await rerunsAfterApproval({ rollup: RUNNING }), [], "it settles by itself");
  assert.deepEqual(await rerunsAfterApproval({ rollup: FAILED, log: refusalLog("- #5827 IS HELD by chairman, so it must not merge.") }), []);
  assert.deepEqual(await rerunsAfterApproval({ rollup: [...FAILED, check("ts", "FAILURE")], unrequiredRed: ["ts"] }), [], "another job of the run failed");
});

/** The reruns asked for after two looks at an approved, unheld head with both jobs cancelled, on a pull request the code host reads as `feedback`. */
async function rerunsWithBothCancelled(feedback: object) {
  const run = await approvedWithBothCancelled(feedback);
  await run.pool.reviewNewHeads();
  await run.pool.reviewNewHeads();
  return run.reruns();
}

/** An approved, unheld head with both jobs cancelled, on a pull request the code host reads as `feedback`. */
async function approvedWithBothCancelled(feedback: object) {
  const run = await world({ rollup: CANCELLED });
  run.approve();
  run.pull.feedback = feedback;
  return run;
}

/** What the cancelled-gate rerun acts on: armed, and BLOCKED behind the cancelled `gate` of `run`. */
const blockedBehind = (run: number) => ({ armed: true, blocked: true, cancelledRequired: [{ name: "gate", detailsUrl: jobOf(run, 52) }] });

test("HEY-391: a deliberateRefusals cancelled with its gate is rerun after the approval when the cancelled-gate rerun does not reach it", async () => {
  for (const feedback of [{}, { ...blockedBehind(CODE_RUN), armed: false }, blockedBehind(META_RUN)]) {
    assert.deepEqual(await rerunsWithBothCancelled(feedback), [[jobOf(CODE_RUN)]], JSON.stringify(feedback));
  }
});

test("HEY-391: a deliberateRefusals cancelled with its gate is left to the cancelled-gate rerun on an armed, blocked pull request", async () => {
  const run = await approvedWithBothCancelled(blockedBehind(CODE_RUN));
  await run.pool.reviewNewHeads();
  assert.deepEqual(run.reruns(), []);
});

test("HEY-391: a cancelled deliberateRefusals is not rerun while the pull request cannot be read, and is at the next look", async () => {
  const run = await approvedWithBothCancelled({});
  const read = run.host.readPullFeedback;
  run.host.readPullFeedback = async () => null;
  await run.pool.reviewNewHeads();
  assert.deepEqual(run.reruns(), []);
  run.host.readPullFeedback = read;
  await run.pool.reviewNewHeads();
  assert.deepEqual(run.reruns(), [[jobOf(CODE_RUN)]]);
});

test("HEY-391: a cancelled deliberateRefusals whose head's newest gate is not cancelled is rerun", async () => {
  const rollup = [...CANCELLED, check("deliberateRefusals", "SUCCESS", META_RUN), check("gate", "FAILURE", META_RUN)];
  assert.deepEqual(await rerunsAfterApproval({ rollup }), [[jobOf(CODE_RUN)]]);
});

test("HEY-391: with a failed deliberateRefusals in both runs of a head, each run is asked once, the older first, on separate looks", async () => {
  const run = await world({ rollup: BOTH_FAILED });
  run.approve();
  await run.pool.reviewNewHeads();
  assert.deepEqual(run.reruns(), [[jobOf(CODE_RUN)]]);
  await run.pool.reviewNewHeads();
  await run.pool.reviewNewHeads();
  assert.deepEqual(run.reruns(), [[jobOf(CODE_RUN)], [jobOf(META_RUN)]]);
});

test("HEY-391: an older cancelled run is not rerun while the newest deliberateRefusals failed for another reason", async () => {
  const rollup = [check("deliberateRefusals", "CANCELLED"), check("deliberateRefusals", "FAILURE", META_RUN), check("gate", "FAILURE", META_RUN), ...PASSED];
  assert.deepEqual(await rerunsAfterApproval({ rollup, log: refusalLog("- TESTS FIRST: no test changed.") }), []);
});

test("HEY-391: an approval carried from an equal patch to a head the hold kept from green reruns the failed deliberateRefusals", async () => {
  const run = await world({ rollup: FAILED });
  run.pull.patchIds = { [FIRST]: "one", [SECOND]: "one" };
  run.pull.reviews = [review("APPROVED", FIRST, 1)];
  await run.pool.reviewNewHeads();
  assert.deepEqual(run.reviewer.started, [], "the carried approval is the head's verdict, so no reviewer is started for one the door would refuse");
  run.pull.view = { ...run.pull.view, labels: [] };
  writeHolds(run.stateDir, {});
  await run.pool.reviewNewHeads();
  assert.deepEqual(run.reruns(), [[jobOf(CODE_RUN)]]);
});

const HAND: Hold = { key: "A11-955", since: NOW, forPerson: true, byHand: { who: null, at: "2026-12-25T01:00:00Z" } };

test("HEY-468: under a disarm's hold alone, or beside a review's, the reviewer starts from the early pass, the full sweep and review", async () => {
  for (const hold of [HAND, { ...BOARD_HOLD, byHand: HAND.byHand }]) {
    for (const [why, options] of STARTS) assert.deepEqual(await startedByEach({ ...options, hold }), [1, 1, 1], why);
  }
});

test("HEY-561: under a hold on purpose no reviewer starts from the early pass or the full sweep, and the owner's review still starts one", async () => {
  const hold: Hold = { key: "A11-955", since: NOW, forPerson: true, onPurpose: { reason: "the migration", who: null, at: "2026-12-25T01:00:00Z" } };
  for (const [why, options] of STARTS) assert.deepEqual(await startedByEach({ ...options, hold }), [0, 0, 1], why);
});

const ENDED: World = { rollup: FAILED, hold: "none", labels: [] };

test("HEY-468: a failed deliberateRefusals that an ended hold left behind gets its reviewer", async () => {
  assert.deepEqual(await startedByEach(ENDED), [1, 1, 1]);
});

const LEFT_NOT_STARTING: readonly (readonly [string, World])[] = [
  ["a log with another reason", { ...ENDED, log: refusalLog(BOARD_REASON, "- TESTS FIRST: no test changed.") }],
  ["a log that cannot be read", { ...ENDED, log: "unreadable" }],
  ["a host that names no labels", { ...ENDED, labels: "unnamed" }],
  ["a record that cannot be read", { ...ENDED, record: "{" }],
  ["another hold label", { ...ENDED, labels: ["hold:chairman"] }],
  ["a record that still has it", { ...ENDED, hold: { key: "A11-955", since: NOW } }],
  ["one still running, with no label", { ...ENDED, rollup: RUNNING }],
];

test("HEY-468: what an ended hold left behind starts no reviewer when anything else may be why it failed", async () => {
  for (const [why, options] of LEFT_NOT_STARTING) assert.deepEqual(await startedByEach(options), [0, 0, 0], why);
});

test("HEY-468: an approved, green pull request under a disarm's hold keeps its label and record, and the arm bot is asked for nothing", async () => {
  for (const reviews of [APPROVED, [review("APPROVED", FIRST, 1)]]) assert.deepEqual(await touchedWhileHeld(reviews), [[], [], HAND]);
});

/** What the reviewer's passes do to an approved (by `reviews`), green head under a disarm's hold: the arm bot's asks, the calls to the host's hold, and the record. */
async function touchedWhileHeld(reviews: typeof APPROVED) {
  const run = await world({ rollup: [check("deliberateRefusals", "SUCCESS"), check("gate", "SUCCESS"), ...PASSED], hold: HAND });
  Object.assign(run.pull, { settled: true, reviews, patchIds: { [FIRST]: "one", [SECOND]: "one" } });
  await run.pool.startGreenReviewers();
  await run.pool.reviewNewHeads();
  await run.pool.reviewNewHeads();
  return [run.host.stackMerges.requests, run.host.queues.holds, readHolds(run.stateDir)[run.url]];
}
