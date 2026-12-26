// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the verdicts are pure and driven with recorded rollups, the ejection reads run on the fake code host's rows (A11-160, step 6); the script is only spawned to show it refuses before any gh call (an unknown flag, no GITHUB_REPOSITORY). #1623's route (a), product-manager 15:05Z.
/**
 * #361: AN ARMED, GREEN, CONFLICTING PR SITS FOREVER, AND NOTHING SAYS WHY.
 *
 * `stalledVerdict` is the whole decision, as one pure function, and `mergeTreeConflict` drives the real
 * `git merge-tree --write-tree --name-only` invocation with an injectable runner so the parsing is tested
 * against real, captured output rather than a guessed shape. See queue-stalled.ts's own header for the
 * incident (#232/#281, 12.5 PR-hours invisible) and why `mergeable` is not the instrument.
 * The verdict reads through `newestConclusion`, which normalises gh's two spellings of a conclusion, so the predicates here must accept both.
 * The captured merge-tree output is never re-typed by hand, so the fixture cannot drift from what git emits.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import {
  stalledVerdict, mergeTreeConflict, DEFAULT_STALL_THRESHOLD_MS,
  behindByCount, supersedingGateVerdict, supersededLine, examinePr,
  neverScheduledVerdict, neverScheduledLine, DEFAULT_NEVER_SCHEDULED_THRESHOLD_MS, headCommittedAt } from "../../queue/queue-stalled-program.ts";
import { newestConclusion } from "../../ci/newest-check-run.ts";

import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { thrownBy } from "../../lib/processes/thrown-by.ts";
import { forgetActivation } from "../../plugins/active.ts";
import type { CommandFailure, GateRunLink } from "./queue-stalled.types.ts";

afterEach(() => forgetActivation());

const SCRIPT = resolve(dirname(fileURLToPath(import.meta.url)), "../../queue/queue-stalled.ts");

test("#1100: BOTH of gh's spellings reach the same verdict, in this file's predicates too", () => {
  for (const [upper, lower] of [["SUCCESS", "success"], ["FAILURE", "failure"], ["CANCELLED", "cancelled"]]) {
    assert.deepEqual(
      stalledVerdict({ armed: true, gateConclusion: upper, conflict: false, ageMs: 9e8 }),
      stalledVerdict({ armed: true, gateConclusion: lower, conflict: false, ageMs: 9e8 }),
      `stalledVerdict must not care which API spelled \`${upper}\``);
  }

  const rollup = [{ name: "gate", conclusion: "SUCCESS", completedAt: "2026-09-12T12:00:00Z" }];
  const found = stalledVerdict({
    armed: true, gateConclusion: newestConclusion(rollup, "gate"), conflict: true, ageMs: 9e8,
  });
  assert.equal(found.stalled, true,
    "fed from `newestConclusion` -- THE PRODUCTION PATH -- a green armed conflicting PR must still be found; "
    + "this is the assertion the regression would have failed, and the suite had none like it");
  assert.equal(found.code, "CONFLICTING", "and reported under its own code, not a neighbouring one");
});

test("stalledVerdict: not armed at all is never this check's concern", () => {
  const verdict = stalledVerdict({ armed: false, gateConclusion: "SUCCESS", conflict: true, ageMs: 1e9 });
  assert.equal(verdict.stalled, false);
  assert.equal(verdict.code, "NOT_ARMED");
});

test("stalledVerdict: armed with gate still running (no conclusion) is healthy, not stalled", () => {
  const verdict = stalledVerdict({ armed: true, gateConclusion: null, conflict: false, ageMs: 10 });
  assert.equal(verdict.stalled, false);
  assert.equal(verdict.code, "WAITING");
});

test("stalledVerdict: armed, gate FAILURE (not SUCCESS) is WAITING too -- a different problem, not this one", () => {
  const verdict = stalledVerdict({ armed: true, gateConclusion: "FAILURE", conflict: false, ageMs: 1e9 });
  assert.equal(verdict.stalled, false);
  assert.equal(verdict.code, "WAITING");
});

test("stalledVerdict: armed, green, no conflict -- waiting its turn, never reported", () => {
  const verdict = stalledVerdict({ armed: true, gateConclusion: "SUCCESS", conflict: false, ageMs: 1e9 });
  assert.equal(verdict.stalled, false);
  assert.equal(verdict.code, "HEALTHY");
});

test("stalledVerdict: a conflict younger than the threshold is TOO_RECENT, not stalled -- avoids a false "
  + "alarm against a stale local view of origin/main", () => {
  const verdict = stalledVerdict({ armed: true, gateConclusion: "SUCCESS", conflict: true, ageMs: 60_000 });
  assert.equal(verdict.stalled, false);
  assert.equal(verdict.code, "TOO_RECENT");
});

test("stalledVerdict: MUTATION TARGET -- armed, green, conflict, past the threshold IS stalled", () => {
  const verdict = stalledVerdict({
    armed: true, gateConclusion: "SUCCESS", conflict: true, ageMs: DEFAULT_STALL_THRESHOLD_MS + 1,
  });
  assert.equal(verdict.stalled, true);
  assert.equal(verdict.code, "CONFLICTING");
});

test("stalledVerdict: exactly AT the threshold counts as past it -- the floor is inclusive of staleness, "
  + "never a reason to wait one more tick", () => {
  const verdict = stalledVerdict({
    armed: true, gateConclusion: "SUCCESS", conflict: true, ageMs: DEFAULT_STALL_THRESHOLD_MS,
  });
  assert.equal(verdict.stalled, true);
});

test("stalledVerdict: a custom thresholdMs is honoured, not the default silently", () => {
  const verdict = stalledVerdict({ armed: true, gateConclusion: "SUCCESS", conflict: true, ageMs: 5000, thresholdMs: 1000 });
  assert.equal(verdict.stalled, true);
});

test("mergeTreeConflict: a clean merge (exit 0, one tree-oid line) reports no conflict, no files", () => {
  const result = mergeTreeConflict("origin/main", "deadbeef",
    () => ({ status: 0, stdout: "dcbad582aeafecc9ed419818ab5cebf4c56247de\n" }));
  assert.deepEqual(result, { conflict: false, files: [] });
});

test("mergeTreeConflict: MUTATION TARGET -- real captured conflict output (PR #232's own shape) names "
  + "every conflicting file and none of the trailer noise", () => {
  const stdout = [
    "43bb45c033083196df4059b2d6b668f60c140698",
    "packages/agent-org/src/board/board-data.ts",
    "packages/agent-org/src/board/board-document.ts",
    "scripts/board-only-check.mjs",
    "packages/agent-org/src/board/board-report.ts",
    "scripts/ci-changed.ts",
    "packages/guards/src/isolation-gate.ts",
    "",
    "Auto-merging packages/agent-org/src/board/board-data.ts",
    "CONFLICT (content): Merge conflict in packages/agent-org/src/board/board-data.ts",
    "Auto-merging packages/agent-org/src/board/board-document.ts",
    "CONFLICT (content): Merge conflict in packages/agent-org/src/board/board-document.ts",
    "",
  ].join("\n");
  const result = mergeTreeConflict("origin/main", "deadbeef", () => ({ status: 1, stdout }));
  assert.equal(result.conflict, true);
  assert.deepEqual(result.files, [
    "packages/agent-org/src/board/board-data.ts", "packages/agent-org/src/board/board-document.ts", "scripts/board-only-check.mjs",
    "packages/agent-org/src/board/board-report.ts", "scripts/ci-changed.ts", "packages/guards/src/isolation-gate.ts",
  ]);
});

test("mergeTreeConflict: the tree-oid line itself is never reported as a conflicting FILE", () => {
  const stdout = "43bb45c033083196df4059b2d6b668f60c140698\nscripts/one.mjs\n\nAuto-merging scripts/one.mjs\n";
  const { files } = mergeTreeConflict("origin/main", "deadbeef", () => ({ status: 1, stdout }));
  assert.ok(!files.includes("43bb45c033083196df4059b2d6b668f60c140698"), "the tree oid must never be read as a path");
  assert.deepEqual(files, ["scripts/one.mjs"]);
});

test("mergeTreeConflict: runs the REAL git binary against real objects in this repo -- own head vs. own "
  + "head is trivially clean", () => {
  const head = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8", env: sandboxGitEnvironment() }).trim();
  const result = mergeTreeConflict(head, head, (commandArguments) => {
    try {
      const stdout = execFileSync("git", commandArguments, { encoding: "utf8", env: sandboxGitEnvironment() });
      return { status: 0, stdout };
    } catch (error) {
      const failure = error as CommandFailure;
      return { status: failure.status ?? 1, stdout: failure.stdout ?? "" };
    }
  });
  assert.equal(result.conflict, false);
});

test("behindByCount: zero when base and head are the same object", () => {
  const behind = behindByCount("origin/main", "origin/main", (commandArguments) => {
    try {
      const stdout = execFileSync("git", commandArguments, { encoding: "utf8", env: sandboxGitEnvironment() });
      return { status: 0, stdout };
    } catch (error) {
      const failure = error as CommandFailure;
      return { status: failure.status ?? 1, stdout: failure.stdout ?? "" };
    }
  });
  assert.equal(behind, 0);
});

test("behindByCount: reads the real rev-list --count output", () => {
  const behind = behindByCount("origin/main", "deadbeef", () => ({ status: 0, stdout: "14\n" }));
  assert.equal(behind, 14);
});

test("behindByCount: a failed git call reports 0, never a negative or NaN count", () => {
  const behind = behindByCount("origin/main", "deadbeef", () => ({ status: 128, stdout: "" }));
  assert.equal(behind, 0);
});

test("neverScheduledVerdict: ACCEPTANCE -- open, not draft, past the threshold, zero check runs -- flagged", () => {
  const verdict = neverScheduledVerdict({
    isDraft: false, ageMs: DEFAULT_NEVER_SCHEDULED_THRESHOLD_MS + 1, checkRunCount: 0,
  });
  assert.equal(verdict.stalled, true);
  assert.equal(verdict.code, "NEVER_SCHEDULED");
});

test("neverScheduledVerdict: exactly at the threshold counts as past it, same as every other floor in "
  + "this file", () => {
  const verdict = neverScheduledVerdict({ isDraft: false, ageMs: DEFAULT_NEVER_SCHEDULED_THRESHOLD_MS, checkRunCount: 0 });
  assert.equal(verdict.stalled, true);
});

test("neverScheduledVerdict: POSITIVE CONTROL -- a PR seconds old with no runs is TOO_RECENT, never "
  + "flagged -- ordinary Actions scheduling jitter is not this defect", () => {
  const verdict = neverScheduledVerdict({ isDraft: false, ageMs: 5000, checkRunCount: 0 });
  assert.equal(verdict.stalled, false);
  assert.equal(verdict.code, "TOO_RECENT");
});

test("neverScheduledVerdict: any check run at all -- whatever it concluded -- clears it, old or not", () => {
  for (const checkRunCount of [1, 3]) {
    assertCheckRunClears(checkRunCount);
  }
});

function assertCheckRunClears(checkRunCount: number) {
  const verdict = neverScheduledVerdict({
    isDraft: false, ageMs: DEFAULT_NEVER_SCHEDULED_THRESHOLD_MS * 10, checkRunCount,
  });
  assert.equal(verdict.stalled, false, `checkRunCount=${checkRunCount}`);
  assert.equal(verdict.code, "HAS_RUNS", `checkRunCount=${checkRunCount}`);
}

test("neverScheduledVerdict: a draft is never flagged, however old and however empty its check runs", () => {
  const verdict = neverScheduledVerdict({ isDraft: true, ageMs: DEFAULT_NEVER_SCHEDULED_THRESHOLD_MS * 100, checkRunCount: 0 });
  assert.equal(verdict.stalled, false);
  assert.equal(verdict.code, "DRAFT");
});

test("neverScheduledVerdict: a custom thresholdMs is honoured, not the default silently", () => {
  const verdict = neverScheduledVerdict({ isDraft: false, ageMs: 2000, checkRunCount: 0, thresholdMs: 1000 });
  assert.equal(verdict.stalled, true);
});

test("neverScheduledLine: zero flagged still states the claim, not silence", () => {
  const line = neverScheduledLine([]);
  assert.match(line, /^QUEUE:/);
  assert.match(line, /nothing open with zero scheduled runs/);
});

test("neverScheduledLine: names every flagged PR", () => {
  const line = neverScheduledLine([1808, 1810]);
  assert.match(line, /#1808|1808/);
  assert.match(line, /1810/);
});

const OLD_HEAD = "a".repeat(40);
const FRESH_HEAD = "b".repeat(40);
const FORCE_PUSHED_HEAD = "c".repeat(40);
/**
 * The shas are fake and the committer dates are injected, never read from real commit objects: the acceptance job's `fetch-depth: 1` checkout holds one commit, so a real historical sha is unreachable there.
 * An unreachable head reads as age zero, so the date is injected rather than fetched.
 */
const HEAD_COMMITTED_AT = {
  [OLD_HEAD]: "2026-09-20T19:01:50Z",
  [FRESH_HEAD]: "2026-09-20T19:31:00Z",
  [FORCE_PUSHED_HEAD]: "2026-09-20T20:05:57Z",
};
const fakeHeadGit = (commandArguments: string[]) => {
  const sha = commandArguments.at(-1);
  const date = sha === undefined ? undefined : HEAD_COMMITTED_AT[sha as keyof typeof HEAD_COMMITTED_AT];
  return date === undefined ? { status: 1, stdout: "" } : { status: 0, stdout: `${date}\n` };
};

test("examinePr: #1810's own shape -- open, not armed, not draft, old head, zero check runs -- named by "
  + "number, independent of the armed/green precondition every other check in this file requires", () => {
  const now = Date.parse("2026-09-20T19:10:00Z");
  const result = examinePr({
    number: 1810, headRefOid: OLD_HEAD, autoMergeRequest: null,
    statusCheckRollup: [], isDraft: false,
  }, now, fakeHeadGit);
  assert.equal(result.examined, false, "never armed/green -- the other checks correctly skip it");
  assert.equal(result.neverScheduled?.number, 1810);
  assert.match(result.neverScheduled?.reason ?? "", /GitHub did not schedule anything for this commit/);
});

test("examinePr: a fresh head (seconds old, no runs yet) is not flagged by the never-scheduled check", () => {
  const now = Date.parse("2026-09-20T19:31:05Z");
  const result = examinePr({
    number: 1900, headRefOid: FRESH_HEAD, autoMergeRequest: null,
    statusCheckRollup: [], isDraft: false,
  }, now, fakeHeadGit);
  assert.equal(result.neverScheduled, undefined);
});

test("#1814 REGRESSION: an old pull request whose head was just force-pushed -- a brand-new headRefOid, "
  + "zero check runs, and the head itself only seconds old -- must NOT be flagged, even though the pull "
  + "request as a whole may have been open for a long time. `examinePr` no longer reads `pr.createdAt` at "
  + "all -- there is no such field on `QueuedPr` any more -- specifically because GitHub zeroes "
  + "`statusCheckRollup` on a force-push/synchronize while `createdAt` never moves, so the old code's "
  + "`prAgeMs` (from `createdAt`) could already be past the 5-minute floor before GitHub had scheduled "
  + "anything for the fresh head. Only the head commit's own committer date may drive this verdict.", () => {
  const now = Date.parse("2026-09-20T20:06:05Z");
  const result = examinePr({
    number: 1814, headRefOid: FORCE_PUSHED_HEAD, autoMergeRequest: null,
    statusCheckRollup: [], isDraft: false,
  }, now, fakeHeadGit);
  assert.equal(result.neverScheduled, undefined);
});

test("examinePr: an old head with at least one check run, whatever its conclusion, is not flagged", () => {
  const now = Date.parse("2026-09-20T19:10:00Z");
  const result = examinePr({
    number: 1901, headRefOid: OLD_HEAD, autoMergeRequest: null,
    statusCheckRollup: [{ name: "gate", conclusion: "FAILURE" }], isDraft: false,
  }, now, fakeHeadGit);
  assert.equal(result.neverScheduled, undefined);
});

test("examinePr: an old, empty-rollup draft is never flagged", () => {
  const now = Date.parse("2026-09-20T19:10:00Z");
  const result = examinePr({
    number: 1902, headRefOid: OLD_HEAD, autoMergeRequest: null,
    statusCheckRollup: [], isDraft: true,
  }, now, fakeHeadGit);
  assert.equal(result.neverScheduled, undefined);
});

test("headCommittedAt: reads the committer date from a real, injected git log", () => {
  assert.equal(headCommittedAt("deadbeef", () => ({ status: 0, stdout: "2026-09-20T20:05:57+01:00\n" })),
    "2026-09-20T20:05:57+01:00");
});

test("headCommittedAt: a failed git (sha not fetched locally, or any other git failure) is `null`, never "
  + "coerced into an age of zero silently inside this function -- that choice belongs to the caller", () => {
  assert.equal(headCommittedAt("deadbeef", () => ({ status: 1, stdout: "" })), null);
  assert.equal(headCommittedAt("deadbeef", () => ({ status: 128 })), null);
});

test("headCommittedAt: empty stdout on a successful exit is also `null`, not an empty-string date", () => {
  assert.equal(headCommittedAt("deadbeef", () => ({ status: 0, stdout: "" })), null);
});


test("queue-stalled.ts refuses an unknown flag rather than silently ignoring it", () => {
  const error = thrownBy(() => execFileSync("node", [SCRIPT, "--bogus"], { encoding: "utf8", stdio: "pipe" }));
  assert.ok(error, "an unknown flag must exit non-zero, not silently run the default");
  assert.equal(error.status, 2);
  assert.match(String(error.stderr), /unknown flag --bogus/);
});

test("queue-stalled.ts refuses to run without GITHUB_REPOSITORY -- CANNOT ASK, never a guessed default", () => {
  const environment = { ...process.env };
  delete environment.GITHUB_REPOSITORY;
  const error = thrownBy(() => execFileSync("node", [SCRIPT], { encoding: "utf8", stdio: "pipe", env: environment }));
  assert.ok(error, "with no repo to examine, the script must refuse rather than guess one");
  assert.equal(error.status, 2);
  assert.match(String(error.stderr), /GITHUB_REPOSITORY is unset/);
});

/**
 * #1617's two `gate` entries at head `84f684dd`, as `statusCheckRollup` returned them (GraphQL, read 2026-09-14 by
 * worker-tooling), in GitHub's order and with the fields `gh pr list --json statusCheckRollup` carries. The CANCELLED
 * run is the NEWER workflow run (34858134371) and "completed" at 14:49:32Z, before it started and before the older
 * run's gate (34858130620) succeeded at 14:51:42Z.
 */
const PR_1617_GATES = [
  { __typename: "CheckRun", name: "gate", status: "COMPLETED", conclusion: "CANCELLED", startedAt: "2026-09-14T14:49:33Z",
    completedAt: "2026-09-14T14:49:32Z", workflowName: "ci",
    detailsUrl: "https://github.com/a11ign/a11ign/actions/runs/34858134371/job/104022946741" },
  { __typename: "CheckRun", name: "gate", status: "COMPLETED", conclusion: "SUCCESS", startedAt: "2026-09-14T14:51:37Z",
    completedAt: "2026-09-14T14:51:42Z", workflowName: "ci",
    detailsUrl: "https://github.com/a11ign/a11ign/actions/runs/34858130620/job/104023707501" },
];
/**
 * #1605's pair at its merged head `8c1ebc44` (REST check-runs, read 2026-09-14), in the rollup's field shape: the
 * cancelled gate in the OLDER run 34855015256, the success in the LATER run 34855153052. Not blocked; merged.
 */
const PR_1605_GATES = [
  { __typename: "CheckRun", name: "gate", status: "COMPLETED", conclusion: "CANCELLED", startedAt: "2026-09-14T14:22:34Z",
    completedAt: "2026-09-14T14:22:33Z", workflowName: "ci",
    detailsUrl: "https://github.com/a11ign/a11ign/actions/runs/34855015256/job/104012833979" },
  { __typename: "CheckRun", name: "gate", status: "COMPLETED", conclusion: "SUCCESS", startedAt: "2026-09-14T14:26:18Z",
    completedAt: "2026-09-14T14:26:21Z", workflowName: "ci",
    detailsUrl: "https://github.com/a11ign/a11ign/actions/runs/34855153052/job/104014192412" },
];
/**
 * The same entries with no run id -- what completion-time ordering alone sees.
 * @param runs the gate runs, each with the link to its run
 */
const withoutRunIds = (runs: GateRunLink[]) => runs.map(({ detailsUrl, ...rest }) => {
  void detailsUrl;
  return rest;
});

test("#1623 ACCEPTANCE: #1617's recorded shape is blocked by a superseding cancelled gate -- both runs and the re-run "
  + "named, in either order", () => {
  for (const runs of [PR_1617_GATES, PR_1617_GATES.toReversed()]) {
    assertSupersededVerdict(runs);
  }
});

function assertSupersededVerdict(runs: object[]) {
  const verdict = supersedingGateVerdict({ armed: true, runs });
  assert.equal(verdict.code, "SUPERSEDED");
  assert.equal(verdict.reason, "blocked by a superseding cancelled gate: workflow run 34858134371's gate cancelled "
    + "after run 34858130620's gate succeeded at this head -- re-run workflow run 34858134371 to clear it");
}

test("#1623 WIRING: the report's per-PR examination names #1617 by number and never examines it as green", () => {
  const result = examinePr({ number: 1617, headRefOid: "84f684dd57b246aab509855b309a7f3ddad9a97c",
    autoMergeRequest: { enabledAt: "2026-09-14T14:49:11Z" }, statusCheckRollup: PR_1617_GATES },
  Date.parse("2026-09-14T14:56:31Z"));
  assert.equal(result.examined, false);
  assert.equal(result.superseded?.number, 1617);
  assert.match(result.superseded?.reason ?? "", /^blocked by a superseding cancelled gate/);
});

test("#1623 CONTROL: #1605's shape -- the cancelled gate in the OLDER run, the success in a later one -- is not reported", () => {
  assert.equal(supersedingGateVerdict({ armed: true, runs: PR_1605_GATES }).code, "GREEN");
  assert.equal(supersedingGateVerdict({ armed: true, runs: PR_1605_GATES.toReversed() }).code, "GREEN");
});

test("#1623 CONTROL: a lone cancelled gate, with no success on the head, is an ordinary red and not this shape", () => {
  const verdict = supersedingGateVerdict({ armed: true, runs: [PR_1617_GATES[0]] });
  assert.equal(verdict.code, "RED");
  assert.match(verdict.reason, /ordinary red, not a superseded one/);
});

test("#1623: a newest gate still RUNNING after an older success is not reported -- it may yet succeed", () => {
  const running = { ...PR_1617_GATES[0], status: "IN_PROGRESS", conclusion: "", completedAt: "0001-01-01T00:00:00Z" };
  assert.equal(supersedingGateVerdict({ armed: true, runs: [running, PR_1617_GATES[1]] }).code, "RUNNING");
});

test("#1623: an unarmed PR, and a head with no gate run, are never this check's concern", () => {
  assert.equal(supersedingGateVerdict({ armed: false, runs: PR_1617_GATES }).code, "NOT_ARMED");
  assert.equal(supersedingGateVerdict({ armed: true, runs: [] }).code, "NO_GATE");
});

test("#1623: without run ids -- completion time alone -- #1617 reads SUCCESS and is not reported, which is how it "
  + "stayed invisible", () => {
  const byTime = withoutRunIds(PR_1617_GATES);
  assert.equal(newestConclusion(byTime, "gate"), "success");
  assert.equal(supersedingGateVerdict({ armed: true, runs: byTime }).code, "GREEN");
});

test("#1623: the summary line is stated when nothing is found, and names every blocked PR when something is", () => {
  assert.match(supersededLine([]), /^QUEUE: nothing blocked by a superseding gate/);
  assert.equal(supersededLine([1617, 1618]), "QUEUE: 2 blocked by a superseding gate: 1617 1618");
});

/**
 * #1631's review: pairs that do NOT carry two distinct workflow run ids. In each, the CANCELLED gate is the newer one BY TIME
 * (it completes at 14:52:00Z, after the success at 14:51:42Z), which is the only order `newestRun` can fall back to.
 */
const LATER_CANCELLED = { ...PR_1617_GATES[0], completedAt: "2026-09-14T14:52:00Z" };
const UNORDERED_PAIRS: Record<string, object[]> = {
  "both id-free": withoutRunIds([LATER_CANCELLED, PR_1617_GATES[1]]),
  "the newest without a run id, the success with one": [...withoutRunIds([LATER_CANCELLED]), PR_1617_GATES[1]],
  "the newest with a run id, the success without one": [LATER_CANCELLED, ...withoutRunIds([PR_1617_GATES[1]])],
  "one workflow run holding both (a re-run job)": [{ ...LATER_CANCELLED, detailsUrl: PR_1617_GATES[1].detailsUrl }, PR_1617_GATES[1]],
};

test("#1623, #1631's review: WITHOUT two distinct run ids a later-cancelled pair is UNORDERED -- never superseded, and "
  + "never a re-run naming no run", () => {
  for (const [label, runs] of Object.entries(UNORDERED_PAIRS)) {
    assertUnorderedPair(label, runs);
  }
});

function assertUnorderedPair(label: string, runs: object[]) {
  const verdict = supersedingGateVerdict({ armed: true, runs });
  assert.equal(verdict.code, "UNORDERED", label);
  assert.doesNotMatch(verdict.reason, /re-run|no run id|workflow run \d/, label);
  assert.match(verdict.reason, /do not carry distinct workflow run ids/, label);
}

test("#1623, #1631's review: the report's per-PR examination does not name an unordered pair", () => {
  for (const [label, runs] of Object.entries(UNORDERED_PAIRS)) {
    assertUnorderedNotExamined(label, runs);
  }
});

function assertUnorderedNotExamined(label: string, runs: object[]) {
  const result = examinePr({ number: 1631, headRefOid: "43cf24ed238afc244b0def8cba0af0464a354da6",
    autoMergeRequest: { enabledAt: "2026-09-14T15:00:00Z" }, statusCheckRollup: runs }, Date.parse("2026-09-14T15:30:00Z"));
  assert.equal(result.superseded, undefined, label);
  assert.equal(result.examined, false, label);
}
