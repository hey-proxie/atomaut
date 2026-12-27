/**
 * A PR's own test file counts as own by its name, even when the diff touches nothing else.
 * The third case, the pin guard skipping a PR that touches no pinned doc, is not tested here: it runs in a11ign/a11ign's own suite, because this host's checkout of main does not hold the change until it merges.
 * The re-queue asks no session, so a pull request with no holder is re-queued by the same call as one with a holder.
 * A file named only inside node_modules is not the failure's file.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { emptyCanaryState } from "../../org-health/fleet-build-readings.ts";
import { withMachineryFlag } from "../../org-health.ts";
import { CLOSED_UNDER_HALF_FILE, CLOSED_UNDER_HALF_FLAG, closedUnderHalfOrders, rowsClosedUnderOpenHalf } from "../../work-gate/causes/rows-closed-under-half.ts";
import { REENQUEUE_EJECTED_FLAG, failedEntriesSincePush, jobFailuresOf, mergeGroupGreenSince, ownershipOfFailure } from "../../work-gate/causes/pr-ejected.ts";
import { CAUSES, JUDGMENT_CAUSES } from "../../failures/cause-declaration.ts";
import { compareCodeUnits } from "../../lib/code-unit-order.ts";
import { forgetActivation } from "../../plugins/active.ts";

afterEach(() => forgetActivation());

const HOME = "a11ign/a11ign";
const REMOVED_AT = "2026-10-11T17:16:00Z";
const PIN_GUARD = "packages/guards/src/docs-release-pin-currency.real-tree.test.ts";
const PIN_GUARD_TEST_NAME = "no tracked doc pins an a11ign release more than one minor behind the release v0 points at";

const ON = withMachineryFlag(emptyCanaryState(), { name: REENQUEUE_EJECTED_FLAG, on: true });
/**
 * The TAP failure of the pin guard, with the location its diagnostic block carries.
 */
const tapFailure = () => [
  `2026-10-11T17:14:00.0000000Z not ok 812 - ${PIN_GUARD_TEST_NAME}`,
  "2026-10-11T17:14:00.0000000Z   ---",
  `2026-10-11T17:14:00.0000000Z   location: '/home/runner/work/a11y-witness/a11y-witness/${PIN_GUARD}:50:1'`,
  "2026-10-11T17:14:00.0000000Z   ...",
];

/**
 * `gh run view --log-failed`: one `job\tstep\tline` per line, the failing job and the roll-up that echoes it.
 * @param lines the failing job's own lines, before the job and step prefix is added
 */
const logFailed = (lines: string[]) => [
  ...lines.map((line) => `ts\tTest\t${line}`),
  "gate\tEvery job ran\t2026-10-11T17:15:00.0000000Z ##[error]a job reported 'ts', not success",
].join("\n");

const queueNode = (type: string, reason?: string) => ({ __typename: type, reason });
const queueTimeline = (...nodes: object[]) => ({ timelineItems: { nodes } });
const failedEntriesIn = (...nodes: object[]) => failedEntriesSincePush(queueTimeline(...nodes));
const groupRun = (conclusion: string | null, created_at: string, head_branch = "gh-readonly-queue/main/pr-1-a") => ({ head_branch, conclusion, created_at });

test("failedEntriesSincePush counts the trailing queue events and stops at a push", () => {
  const failed = queueNode("RemovedFromMergeQueueEvent", "failed_checks");
  assert.equal(failedEntriesIn(queueNode("PullRequestCommit"), queueNode("AddedToMergeQueueEvent"), failed), 1);
  assert.equal(failedEntriesIn(queueNode("AddedToMergeQueueEvent"), failed, queueNode("AddedToMergeQueueEvent"), failed), 2);
  assert.equal(failedEntriesIn(failed, queueNode("PullRequestCommit"), queueNode("AddedToMergeQueueEvent"), failed), 1, "a push ends the count");
  assert.equal(failedEntriesIn(queueNode("RemovedFromMergeQueueEvent", "dequeued")), 0, "a manual dequeue is not a failed entry");
  assert.equal(failedEntriesSincePush(null), 0);
});

test("mergeGroupGreenSince: the newest group must be settled, green and later than the ejection", () => {
  assert.equal(mergeGroupGreenSince([groupRun("success", "2026-10-11T17:30:00Z")], REMOVED_AT).green, true);
  assert.equal(mergeGroupGreenSince([groupRun("success", "2026-10-11T17:30:00Z"), groupRun("failure", "2026-10-11T17:35:00Z", "gh-readonly-queue/main/pr-2-b")], REMOVED_AT).green, false, "the NEWEST one decides");
  assert.equal(mergeGroupGreenSince([groupRun("success", "2026-10-11T17:30:00Z"), groupRun(null, "2026-10-11T17:30:30Z")], REMOVED_AT).green, false, "one running run of the group");
  assert.equal(mergeGroupGreenSince([groupRun("success", "2026-10-11T17:00:00Z")], REMOVED_AT).green, false, "older than the ejection");
  assert.equal(mergeGroupGreenSince([groupRun("success", "2026-10-11T17:30:00Z", "feature/x")], REMOVED_AT).green, false, "a run that is not a queue branch is no merge group");
});

test("jobFailuresOf: the file a failing job names, per job, the roll-up left out and an unnamed file `null`", () => {
  const pinGuardLog = logFailed(tapFailure());
  assert.deepEqual(jobFailuresOf(pinGuardLog), [{ job: "ts", file: PIN_GUARD }], "the runner's checkout prefix is removed and the roll-up is no cause");
  const lintLog = `lint\tRun\t2026-10-11T17:14:00Z ##[error]src/a.ts:3:1 Unexpected any\nts\tTest\t2026-10-11T17:14:00Z ok 1 - fine`;
  assert.deepEqual(jobFailuresOf(lintLog),
    [{ job: "lint", file: "src/a.ts" }, { job: "ts", file: null }], "a job with no failing line is not outside: it is unnamed");
  assert.deepEqual(jobFailuresOf(""), []);
  assert.deepEqual(jobFailuresOf("ts\tTest\t2026-10-11T17:14:00Z not ok 1 - x\nts\tTest\t2026-10-11T17:14:00Z at /runner/work/r/r/node_modules/pkg/index.js:1:1"), [{ job: "ts", file: null }]);
});

const verdict = (files: Record<string, string | null>, changed: string[] | null) =>
  ownershipOfFailure({ failures: Object.entries(files).map(([job, file]) => ({ job, file })), changed }).kind;

test("ownershipOfFailure: one own file is own, an unnamed one is unknown, and only a fully placed outside is outside", () => {
  assert.equal(verdict({ ts: PIN_GUARD }, ["README.md"]), "outside");
  assert.equal(verdict({ ts: PIN_GUARD, lint: "src/a.ts" }, ["src/a.ts"]), "own", "one own file among others");
  assert.equal(verdict({ ts: PIN_GUARD, lint: null }, ["src/a.ts"]), "unknown", "one job whose log names no file keeps the whole unknown");
  assert.equal(verdict({ ts: PIN_GUARD, lint: null }, ["packages/guards/src/docs-release-pin-currency.ts"]), "own", "a file that IS named and is the PR's outranks an unnamed one");
  assert.equal(verdict({ ts: null }, ["README.md"]), "unknown");
  assert.equal(verdict({ ts: PIN_GUARD }, null), "unknown", "a diff that could not be listed");
  assert.equal(verdict({}, ["README.md"]), "unknown", "no failing job but the roll-up");
});

const AGENT_ORG = "a11ign/agent-org";
/** a11ign#5115 as the tick's list carries it: the half that stayed open, naming a row (#5109) agent-org#1007's merge closed. */
const HALF_5115 = { number: 5115, isDraft: false, body: "Closes #5109\n\nAcceptance: see .acceptance/agent~pm-brief-tests-first-5109.md" };
const openRowsWithout = (...gone: number[]) => [5100, 5109, 5120, 5125].filter((n) => !gone.includes(n)).map((number) => ({ number }));

test("a row closed under an open half is found: a11ign#5115 still names #5109, which is no longer on the tracker's open list", () => {
  const found = rowsClosedUnderOpenHalf({ prs: [HALF_5115], trackers: [{ repo: HOME, rows: openRowsWithout(5109) }], homeRepo: HOME });
  assert.deepEqual(found, [{ row: `${HOME}#5109`, half: `${HOME}#5115` }]);
  const named = { number: 1007, isDraft: false, repo: AGENT_ORG, body: `Closes ${HOME}#5109` };
  assert.deepEqual(rowsClosedUnderOpenHalf({ prs: [named], trackers: [{ repo: HOME, rows: openRowsWithout(5109) }], homeRepo: HOME }), [{ row: `${HOME}#5109`, half: `${AGENT_ORG}#1007`, halfKey: "agent-org" }]);
  const none = (over: object, rows: readonly any[] | null = openRowsWithout(5109)) => rowsClosedUnderOpenHalf({ prs: [{ ...HALF_5115, ...over }], trackers: [{ repo: HOME, rows }], homeRepo: HOME });
  assert.deepEqual(none({}, openRowsWithout()), [], "the row is open: nothing to say");
  assert.deepEqual(none({}, null), [], "the list was REFUSED: absence from a list nobody read is not closure");
  assert.deepEqual(none({}, Array.from({ length: 500 }, (_, at) => ({ number: at + 1 }))), [], "a list at the read's limit may be cut");
  assert.deepEqual(none({ isDraft: true }), [], "a draft is not a half that has been put forward");
  assert.deepEqual(none({ body: "Closes: none -- first half of #5109" }), [], "a pull request that declares it closes nothing names no row");
  assert.deepEqual(rowsClosedUnderOpenHalf({ prs: [HALF_5115], trackers: [{ repo: AGENT_ORG, rows: [] }], homeRepo: HOME }), [], "a row of a tracker nobody listed is not read as closed");
});

test("the order goes to product-manager once per (row, half), names both and the reopen, and the flag OFF reads and writes nothing", () => {
  const directory = mkdtempSync(join(tmpdir(), "closed-under-half-"));
  try {
    assertOrderedOncePerHalf(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("the order's subject is the half's repository KEY, not the basename of its repository (reviewer-agent-org-1060)", () => {
  const directory = mkdtempSync(join(tmpdir(), "closed-under-half-key-"));
  try {
    assertHalfOrdersUseRepositoryKeys(directory);
    assertOwnHalfCarriesNoKey();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("the order carries its own cause, row-closed-under-open-half, and never ready-row-unclaimable (agent-org#1060)", () => {
  const directory = mkdtempSync(join(tmpdir(), "closed-under-half-cause-"));
  try {
    assertClosedUnderHalfOrderCarriesItsCause(directory);
    assertCauseListsKeepHalfCausesApart();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

function assertHalfOrdersUseRepositoryKeys(directory: string) {
  const HALF_ON = withMachineryFlag(emptyCanaryState(), { name: CLOSED_UNDER_HALF_FLAG, on: true });
  const half = (key: string, repository: string, closes: number) => ({ number: 7, isDraft: false, repo: repository, repoKey: key, body: `Closes ${HOME}#${closes}` });
  const prs = [half("layer", "acme/other", 5101), half("layer2", "elsewhere/other", 5102)];
  const orders = closedUnderHalfOrders({ prs, trackers: [{ repo: HOME, rows: [] }], homeRepo: HOME, stateDir: directory, state: HALF_ON, log: () => {} });
  assert.deepEqual(orders.map((order) => order.subject).toSorted(compareCodeUnits), ["pr-layer#7", "pr-layer2#7"]);
  assert.equal(new Set(orders.map((order) => order.causeKey)).size, 2, "two halves, two routing identities");
  assert.match(orders.find((order) => order.subject === "pr-layer#7")!.prompt, /acme\/other#7/, "the prompt keeps the full repository");
}

function assertOwnHalfCarriesNoKey() {
  const own = rowsClosedUnderOpenHalf({ prs: [HALF_5115], trackers: [{ repo: HOME, rows: openRowsWithout(5109) }], homeRepo: HOME });
  assert.equal("halfKey" in own[0], false);
}

function assertClosedUnderHalfOrderCarriesItsCause(directory: string) {
  const HALF_ON = withMachineryFlag(emptyCanaryState(), { name: CLOSED_UNDER_HALF_FLAG, on: true });
  const orders = closedUnderHalfOrders({ prs: [HALF_5115], trackers: [{ repo: HOME, rows: openRowsWithout(5109) }], homeRepo: HOME, stateDir: directory, state: HALF_ON, log: () => {} });
  assert.equal(orders.length, 1);
  assert.equal(orders[0].cause, "row-closed-under-open-half");
  assert.notEqual(orders[0].cause, "ready-row-unclaimable", "a refused claim and a closed row are two causes, and the trace reads them apart");
}

function assertCauseListsKeepHalfCausesApart() {
  assert.ok(CAUSES.includes("row-closed-under-open-half"));
  assert.ok(JUDGMENT_CAUSES.includes("row-closed-under-open-half"), "durable, so wake's expiry does not re-ask it");
  assert.ok(JUDGMENT_CAUSES.includes("ready-row-unclaimable"), "its one meaning, a refused claim, is unchanged");
}

function assertOrderedOncePerHalf(directory: string): void {
  const said: string[] = [];
  const HALF_ON = withMachineryFlag(emptyCanaryState(), { name: CLOSED_UNDER_HALF_FLAG, on: true });
  const ask = (state: typeof ON, prs: object[] = [HALF_5115]) =>
    closedUnderHalfOrders({ prs, trackers: [{ repo: HOME, rows: openRowsWithout(5109) }], homeRepo: HOME, stateDir: directory, state, log: (line) => { said.push(line); } });
  assert.deepEqual(ask(ON), [], "flag OFF (the re-queue flag is on, and is another flag): no order");
  assert.equal(existsSync(join(directory, CLOSED_UNDER_HALF_FILE)), false, "flag OFF: nothing written");
  const first = ask(HALF_ON);
  assert.equal(first.length, 1, said.join(" | "));
  assert.equal(first[0].session, "product-manager");
  assert.equal(first[0].subject, "pr-5115");
  assert.match(first[0].prompt, new RegExp(`Row ${HOME}#5109 is CLOSED, and ${HOME}#5115 .* still .Closes. it`));
  assert.match(first[0].prompt, new RegExp(`gh issue reopen 5109 --repo ${HOME}`));
  assert.deepEqual(ask(HALF_ON), [], "the next tick says nothing: once per row and half");
  assert.deepEqual(ask(HALF_ON, []), [], "the half merged or closed: nothing standing");
  assert.equal(ask(HALF_ON).length, 1, "and a half that stands again is a new reading, because the record was pruned of what no longer stood");
}
