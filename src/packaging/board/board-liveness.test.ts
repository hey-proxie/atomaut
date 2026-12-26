// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh
/**
 * The closure walk reaches `board-data.ts`'s `gh` through `EXIT -> REPO`, a constant, rather than through anything these tests execute.
 * A check about an absence must be shown to fire, because the state it watches for looks exactly like nothing happening.
 * The middle state, no editions with no summaries written, must read ALIVE: collapsing it into STOPPED is the version of this check that gets switched off inside a week.
 * No test here reaches the real code host, a network or a clock: they run on fixtures and the fake code host, and the verdict is a pure function of its inputs.
 * The watchdog runs only on `push`, so a day nobody pushes to main is not checked; a `schedule:` would contradict the header and the pinned test, and a second trigger would fire on every label change.
 * A heading match anywhere in a comment body would let a reply quoting the report read as a fresh edition, reporting a dead schedule as healthy.
 * A check by hours would miss a nineteen-hour silence, since the largest legitimate gap is about 22 hours, so the check counts whole days.
 */
import { declareWalkScope } from "../../lib/walk-scope.ts";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";

import { REPO } from "../../board/board-data.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { watchedRows } from "../../plugins/fakes/watched-rows.test.support.ts";
import type { HeldWorkflowRun } from "./board-liveness.types.ts";
import { EXIT, daysSince, livenessVerdict, newestEditionDay }
  from "../../board/board-schedule-liveness.ts";

const NOW = new Date("2026-09-20T09:00:00Z");

afterEach(() => forgetActivation());

/**
 * The fake code host holding the runs of each workflow of the project's repository; `calls` is what its rows were asked.
 * @param runs `workflow` to its runs, newest first; a workflow it does not hold is a refused read
 */
function runsHeld(runs: Record<string, HeldWorkflowRun[]>) {
  const host = createFakeCodeHost();
  host.rowsWorld.repo = REPO;
  for (const [workflow, held] of Object.entries(runs)) host.rowsWorld.reports.board.workflowRuns.set(`${REPO}@${workflow}`, held);
  const watched = watchedRows(host);
  substituteCodeHost(watched.host);
  return { world: host.rowsWorld, calls: watched.calls };
}
const noRunner = () => assert.fail("the code host's rows are asked, not a runner");

/** No summary was ever written — the gate would refuse every day. */
const HAS_NO_SUMMARY = () => false;
/** A summary was written every day — the gate had no reason to refuse on any of them. */
const HAS_ALL_SUMMARIES = () => true;

test("an edition from today reads ALIVE", () => {
  const verdict = livenessVerdict({ lastDay: "2026-09-20", now: NOW, hasSummary: HAS_ALL_SUMMARIES });
  assert.equal(verdict.code, EXIT.ALIVE);
});

test("a single missed day is not a finding — the gate refusing once is the pipeline working", () => {
  const verdict = livenessVerdict({ lastDay: "2026-09-19", now: NOW, hasSummary: HAS_ALL_SUMMARIES });
  assert.equal(verdict.code, EXIT.ALIVE, "one day without an edition must not accuse the schedule");
});

test("STOPPED: a week of missed editions WITH summaries written accuses the schedule, and names the fix", () => {
  const verdict = livenessVerdict({ lastDay: "2026-09-13", now: NOW, hasSummary: HAS_ALL_SUMMARIES });
  assert.equal(verdict.code, EXIT.STOPPED);
  assert.match(verdict.detail, /disabled after 60 days/,
    "the detail must name the actual mechanism -- a scheduled workflow GitHub disabled for inactivity -- "
    + "because 'the editions stopped' sends a reader to the script and the cause is not in the script");
  assert.match(verdict.detail, /gh workflow enable board-report\.yml/,
    "and it must carry the command that fixes it: a diagnosis with no next command is where an "
    + "investigation stops");
});

test("NOT stopped: the same week of missed editions with NO summaries is the gate working, not a fault", () => {
  const verdict = livenessVerdict({ lastDay: "2026-09-13", now: NOW, hasSummary: HAS_NO_SUMMARY });
  assert.equal(verdict.code, EXIT.ALIVE,
    "no summary means the 08:00 job refused by design; accusing the schedule here would report a working "
    + "gate as a broken one");
  assert.match(verdict.detail, /the missing thing is the summary/);
});

test("never published at all is stated as its own state, not folded into 'stopped since'", () => {
  const verdict = livenessVerdict({ lastDay: null, now: NOW, hasSummary: HAS_ALL_SUMMARIES });
  assert.equal(verdict.code, EXIT.STOPPED);
  assert.match(verdict.headline, /NO board edition has ever been published/,
    "a pipeline nobody has run and one that has died need different first moves, so they must not print "
    + "the same sentence");
});

test("the newest edition is read from the HEADING, and the newest wins regardless of comment order", () => {
  const bodies = [
    "# Board report — 2026-09-11\n\nsome text",
    "not an edition at all, just a comment",
    "# Board report — 2026-09-18\n\nsome text",
    "# Board report — 2026-09-04\n\nsome text",
  ];
  assert.equal(newestEditionDay(bodies), "2026-09-18");
});

test("a comment that merely MENTIONS an edition is not mistaken for one", () => {
  assert.equal(newestEditionDay(["I was reading the # Board report — 2026-09-18 and had a question"]), null,
    "the heading must be at the start of a line; an inline mention is somebody talking ABOUT an edition");
  assert.equal(newestEditionDay([]), null, "no comments is no edition, never a date");
});

test("daysSince counts whole days, so 'today' is 0 and does not read as stale", () => {
  assert.equal(daysSince("2026-09-20", NOW), 0);
  assert.equal(daysSince("2026-09-17", NOW), 3);
});

import { missedTodaysWindow } from "../../board/board-schedule-liveness.ts";
import { hostWorkflowFile, hoursSincePreviousRun, watchdogSilenceLine }
  from "../../board/board-schedule-liveness.ts";

/**
 * This guard reads only `.agent-org`, so a diff that cannot reach it need not run this file.
 * An undeclared scope means unbounded, which is why the selector runs 173 always-run guards on every pull request.
 * The declaration is enforced: `declareWalkScope` observes what this file reads and fails it if anything lands outside the scope, so a scope that is too narrow is loud.
 * `.agent-org` is in the scope because importing `repo-identity.mjs` reads the project's declaration, `.agent-org/project.json`, so a change to it reaches this file.
 */
export const WALK_SCOPE = [".agent-org"];
await declareWalkScope(import.meta.url);

test("#590 NOT A STALENESS THRESHOLD: 'not yet' and 'did not' stay different answers", () => {
  const today = "2026-09-09";
  assert.equal(missedTodaysWindow({ runDays: [], today, londonHour: 6, afterHour: 8 }), null);
  assert.equal(missedTodaysWindow({ runDays: ["2026-09-08"], today, londonHour: 9, afterHour: 8 }), true);
  assert.equal(missedTodaysWindow({ runDays: [today, "2026-09-01"], today, londonHour: 9, afterHour: 8 }), false);
  assert.equal(missedTodaysWindow({ runDays: null, today, londonHour: 9, afterHour: 8 }), null);
});

test("#590 MUTATION TARGET: the nineteen-hour silence a staleness threshold could not have caught", () => {
  assert.equal(
    missedTodaysWindow({ runDays: ["2026-09-08"], today: "2026-09-09", londonHour: 8, afterHour: 8 }),
    true, "a run yesterday and none today, asked after the deadline hour, is the finding");
});

/**
 * The env a call passes: the workflow file is read from the run rather than written down, and `process.env` outside Actions has no `GITHUB_WORKFLOW_REF`.
 */
const IN_TRUNK = { GITHUB_WORKFLOW_REF: "a11ign/a11ign/.github/workflows/trunk.yml@refs/heads/main" };

test("#272 the previous run is read at INDEX 1, because index 0 is this run reporting on itself", () => {
  const now = new Date("2026-09-09T18:00:00Z");
  runsHeld({ "trunk.yml": [{ createdAt: "2026-09-09T17:59:00Z" }, { createdAt: "2026-09-09T12:00:00Z" }] });
  const hours = hoursSincePreviousRun(noRunner, now, IN_TRUNK);
  assert.equal(Math.round(hours ?? -1), 6,
    "index 0 would answer ~0h — true, useless, and indistinguishable from a healthy answer");
});

test("#272 UNREADABLE SAYS SO -- a failed lookup is not `it ran recently`", () => {
  const refusing = runsHeld({ "trunk.yml": [{ createdAt: "2026-09-09T17:59:00Z" }, { createdAt: "2026-09-09T12:00:00Z" }] });
  refusing.world.failures.set("workflowRunListOf", new Error("gh: not authenticated"));
  assert.equal(hoursSincePreviousRun(noRunner, new Date(), IN_TRUNK), null);
  runsHeld({ "trunk.yml": [{ createdAt: "2026-09-09T17:59:00Z" }] });
  assert.equal(
    hoursSincePreviousRun(noRunner, new Date(), IN_TRUNK),
    null, "one run means there is no PREVIOUS run to measure -- the answer is unknown, not zero");
  assert.match(String(watchdogSilenceLine(null)), /UNKNOWN/);
  assert.match(String(watchdogSilenceLine(null)), /Unknown is not recent/);
});

test("#1154: the workflow asked for is the one this run is executing, not a name in the source", () => {
  const held = runsHeld({
    "trunk.yml": [{ createdAt: "2026-09-09T17:59:00Z" }, { createdAt: "2026-09-09T12:00:00Z" }],
    "board-liveness.yml": [{ createdAt: "2026-09-09T17:59:00Z" }, { createdAt: "2026-09-08T18:00:00Z" }],
  });
  const hours = hoursSincePreviousRun(noRunner, new Date("2026-09-09T18:00:00Z"), IN_TRUNK);
  assert.deepEqual(held.calls.filter((c) => c.op === "workflowRunListOf").map((c) => c.request.workflow), ["trunk.yml"],
    "the file comes from GITHUB_WORKFLOW_REF; a literal here is a name that outlives the workflow");
  assert.equal(Math.round(hours ?? -1), 6, "board-liveness.yml was deleted by #901 and its endpoint still answers with frozen runs: 30 hours, were it asked");
});

test("#1154: OUTSIDE ACTIONS THE ANSWER IS UNKNOWN, and no call is made at all", () => {
  const held = runsHeld({ "trunk.yml": [{ createdAt: "2026-09-09T17:59:00Z" }, { createdAt: "2026-09-09T12:00:00Z" }] });
  assert.equal(hoursSincePreviousRun(noRunner, new Date(), {}), null,
    "a guessed workflow name is worse than no answer here -- watchdogSilenceLine EXPLAINS the number it "
    + "is given, so a wrong number arrives with a confident and untrue cause attached to it");
  assert.deepEqual(held.calls, [], "nothing to ask about means nothing is asked");
});

test("#1154: the ref is split at the `@` first, because the git ref half contains slashes too", () => {
  assert.equal(hostWorkflowFile({ GITHUB_WORKFLOW_REF: "o/r/.github/workflows/trunk.yml@refs/heads/main" }),
    "trunk.yml", "taking the basename before cutting the `@` would yield `main`");
  assert.equal(hostWorkflowFile({ GITHUB_WORKFLOW_REF: "o/r/.github/workflows/nightly.yaml@refs/tags/v1" }),
    "nightly.yaml");
  assert.equal(hostWorkflowFile({ GITHUB_WORKFLOW_REF: "o/r/.github/workflows/ci.yml@refs/heads/feature@2" }),
    "ci.yml", "cut at the FIRST `@` -- a branch name may contain one");
  assert.equal(
    hostWorkflowFile({ GITHUB_WORKFLOW_REF: "o/r/.github/workflows/reusable-build-test.yml@refs/heads/main" }),
    "reusable-build-test.yml", "the run being reported on is the reusable one, not `ci.yml` that called it");
  for (const ref of [undefined, "", " ".repeat(3), "o/r/.github/workflows/trunk@refs/heads/main", "refs/heads/main"]) {
    assert.equal(hostWorkflowFile({ GITHUB_WORKFLOW_REF: ref }), null,
      `a ref that does not resolve to a workflow FILE must be null, not a guess: ${String(ref)}`);
  }
});

test("#272 past the threshold the line is a warning ABOUT THE CHECK, not about the board -- a reader who "
  + "sees `editions are arriving` has no way to know the sentence is a day old", () => {
  const quiet = String(watchdogSilenceLine(30));
  assert.match(quiet, /WARNING ABOUT THIS CHECK, NOT ABOUT THE BOARD/);
  assert.match(quiet, /30h/);
  assert.match(quiet, /nobody pushed/, "it must name the mechanism, or the reader cannot act on it");

  const fine = String(watchdogSilenceLine(3));
  assert.match(fine, /3h/, "and under the threshold it still prints the number");
  assert.doesNotMatch(fine, /WARNING/, "a number a reader can weigh beats an alarm they learn to ignore");
});

test("#272 MUTATION: the threshold is 26h, not 24 -- a full day plus a margin, so ordinary drift between "
  + "one push and the next does not read as a dead watchdog", () => {
  assert.doesNotMatch(String(watchdogSilenceLine(25)), /WARNING/);
  assert.match(String(watchdogSilenceLine(26)), /WARNING/);
});
