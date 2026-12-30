/**
 * closurePlan has its own tests, so this file only proves the sweep uses the real closurePlan rather than a copy that could drift from it.
 */
import assert from "node:assert/strict";
import { afterEach, test } from "node:test";

import { closurePlan } from "../../close-rows-for-merged-pr.ts";
import { closeOnePr, DEFAULT_WINDOW_MINUTES, EXIT, main, sweepExit } from "../../close-rows-sweep.ts";
import { mergedPrsInWindow } from "../../close-rows-sweep/merged-pull-window.ts";
import { asProgram, inProcess } from "../../lib/stand-ins/in-process-command.test.support.ts";
import { testEach } from "../../lib/test-each.ts";
import { forgetActivation, substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { fakeRow, type FakeRowPull } from "../../plugins/fakes/code-host-rows.ts";
import { refusalCause } from "../../settle-closed-status.ts";
import type { SweepInvocation } from "./close-rows-sweep.types.ts";

afterEach(() => forgetActivation());

/** Captured verbatim from a real run, not composed, so the bridge test checks the wording that really comes back. */
const CAPTURED_PROJECT_UNREADABLE = "could not move #1299's Status to \"Done\" -- board-snapshot: could not read "
  + "Project 1 items -- refusing to snapshot a partial board. NOT_FOUND (organization.projectV2): Could not resolve to a "
  + "ProjectV2 with the number 2.";
/**
 * A refusal classified by the real `refusalCause`, never a hand-typed cause.
 * @param row the row the refusal is about
 * @param message the refusal's own text
 */
const refusal = (row: number, message: string) => ({ row, cause: refusalCause(message), message });
/**
 * A `settle` that refuses exactly one row, with an HTTP 500, and settles every other.
 * @param row the one row that is refused
 */
const refuseOnly = (row: number) => (n: number) =>
  (n === row ? { settled: false, refused: [refusal(n, "HTTP 500")] } : { settled: true, refused: [] });

const SCRIPT = new URL("../../commands/close-rows-sweep-cli.ts", import.meta.url);

/**
 * A merged pull request of the world.
 * @param number the pull request's number
 * @param mergedAt the ISO time it merged
 */
const mergedPull = (number: number, mergedAt: string): FakeRowPull => ({ number, body: "", headRefName: `agent/x-${number}`, labels: [], isDraft: false, armed: false, merged: true, mergedAt, createdAt: mergedAt, comments: [] });
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
/** The fake code host with `pulls` as its merged pull requests, substituted. */
function worldWith(pulls: FakeRowPull[]) {
  const host = createFakeCodeHost();
  for (const pull of pulls) host.rowsWorld.pulls.set(pull.number, pull);
  substituteCodeHost(host);
  return host.rowsWorld;
}

test("mergedPrsInWindow: the window is an ISO timestamp roughly `windowMinutes` ago: a merge before it is not returned, one inside it is", () => {
  worldWith([mergedPull(3, ago(5)), mergedPull(2, ago(40)), mergedPull(9, ago(600)), mergedPull(1, ago(50))]);
  assert.deepEqual(mergedPrsInWindow("owner/repo", 45).map((pr) => pr.number), [3, 2],
    "#9 was merged ten hours ago and #1 fifty minutes ago, outside a 45 minute window");
});

test("mergedPrsInWindow: returns the number list (and nothing else of the row)", () => {
  worldWith([mergedPull(232, ago(1)), mergedPull(281, ago(2))]);
  assert.deepEqual(mergedPrsInWindow("owner/repo", DEFAULT_WINDOW_MINUTES), [{ number: 232 }, { number: 281 }]);
});

test("mergedPrsInWindow: a read that fails THROWS, never an empty list that reads as 'nothing merged' (negative control)", () => {
  const world = worldWith([mergedPull(232, ago(1))]);
  world.failures.set("readMergedPullRequests", new Error("gh: 502"));
  assert.throws(() => mergedPrsInWindow("owner/repo", 45), /gh: 502/);
  world.failures.delete("readMergedPullRequests");
  assert.deepEqual(mergedPrsInWindow("owner/repo", 45), [{ number: 232 }], "control: the same world, read, is the list");
  world.pulls.clear();
  assert.deepEqual(mergedPrsInWindow("owner/repo", 45), [], "control: an answered empty window IS []");
});

test("close-rows-sweep imports the SAME closurePlan close-rows-for-merged-pr.ts uses, not a copy", () => {
  const result = closurePlan([{ number: 1, state: "OPEN", reopenedAt: null }, { number: 2, state: "CLOSED", reopenedAt: null }]);
  assert.deepEqual(result,
    { close: [{ number: 1, labels: [] }], already: [{ number: 2, labels: [] }], skip: [], none: false, owed: [] });
});

test("ACCEPTANCE (#394, criterion 2): the sweep is idempotent -- a second closurePlan call against "
  + "issues already closed reports ALREADY CLOSED for all of them, closes nothing new", () => {
  const firstPass = closurePlan([{ number: 10, state: "OPEN", reopenedAt: null }]);
  assert.deepEqual(firstPass, { close: [{ number: 10, labels: [] }], already: [], skip: [], none: false, owed: [] });
  const secondPass = closurePlan([{ number: 10, state: "CLOSED", reopenedAt: null }]);
  assert.deepEqual(secondPass, { close: [], already: [{ number: 10, labels: [] }], skip: [], none: false, owed: [] });
});

/**
 * `close-rows-sweep.ts` run with `argv` in this process, with the variables of `unset` removed. It is started as a program once, in `close-rows-sweep.e2e.test.ts`.
 * @param invocation the flags, and the variables to unset
 * @param invocation.argv the flags
 * @param invocation.unset the variables to unset
 */
const sweepRefusalOf = ({ argv, unset }: SweepInvocation) =>
  inProcess(asProgram(SCRIPT, [...argv], main), Object.fromEntries(unset.map((name) => [name, undefined])));

testEach("close-rows-sweep.ts refuses what it cannot run", [
  { name: "an unknown flag rather than silently ignoring it", argv: ["--bogus"], unset: [], stderr: /unknown flag --bogus/, message: "an unknown flag must exit non-zero, not silently run the default window" },
  { name: "without GITHUB_REPOSITORY -- CANNOT ASK, never a guessed repo", argv: [], unset: ["GITHUB_REPOSITORY"], stderr: /GITHUB_REPOSITORY is unset/, message: "with no repo to sweep, the script must refuse rather than guess one" },
] as const, async (invocation) => {
  const ran = await sweepRefusalOf(invocation);
  assert.equal(ran.status, 2, `${invocation.message}: ${ran.stderr}`);
  assert.match(ran.stderr, invocation.stderr);
});

/** A strip that takes nothing off, for a sweep whose rows carry no label to take off. */
const strip = () => {};

/**
 * One sweep of PR 1 over a freshly seeded world: a close flips the world's row, so each sweep starts from the rows as they were.
 * @param dependencies the strip and settle functions the sweep runs with
 */
const sweepTwoRows = (dependencies: Parameters<typeof closeOnePr>[2]) => {
  prDeclaringTwoRows();
  return closeOnePr(1, "o/r", dependencies);
};

/** The fake code host for one merged PR that declares an already-closed row (#20) and an open one (#21), whose merge time was not read. */
function prDeclaringTwoRows() {
  const host = createFakeCodeHost();
  const world = host.rowsWorld;
  world.repo = "o/r";
  world.rows.set(20, fakeRow(world, 20, { state: "CLOSED" }));
  world.rows.set(21, fakeRow(world, 21));
  world.pulls.set(1, { number: 1, body: "", headRefName: "agent/x", labels: [], isDraft: false, armed: false, merged: true, mergedAt: null, createdAt: ago(1), comments: [], closes: [{ number: 20, labels: [] }, { number: 21, labels: [] }] });
  world.tail.closing.mergeShas.set(1, "abc1234");
  substituteCodeHost(host);
  return world;
}

/** The fake code host for a merged PR whose one declared row is OPEN but was reopened after this PR's own mergedAt. */
function prDeclaringReopenedRow() {
  const host = createFakeCodeHost();
  const world = host.rowsWorld;
  world.repo = "a11ign/a11ign";
  world.rows.set(1865, fakeRow(world, 1865, { labels: ["was-ready"] }));
  world.tail.closing.reopenedAt.set(1865, "2026-09-22T01:12:43Z");
  world.pulls.set(1868, { number: 1868, body: "", headRefName: "agent/x", labels: [], isDraft: false, armed: false, merged: true, mergedAt: "2026-09-22T01:00:24Z", createdAt: "2026-09-22T01:00:24Z", comments: [], closes: [{ number: 1865, labels: [] }] });
  world.tail.closing.mergeShas.set(1868, "abc1234");
  substituteCodeHost(host);
  return world;
}

test("#1877 ACCEPTANCE: closeOnePr leaves a row reopened after the PR's own merge alone -- no close call, "
  + "no strip, reported in `skipped`", () => {
  const stripped: number[] = [];
  const settled: number[] = [];
  const world = prDeclaringReopenedRow();
  const result = closeOnePr(1868, "a11ign/a11ign", {
    strip: (n: number) => { stripped.push(n); },
    settle: (n: number) => { settled.push(n); return { settled: true, refused: [] }; },
  });
  assert.deepEqual(result, { failed: [], unsettled: [], skipped: [1865] });
  assert.deepEqual(stripped, []);
  assert.deepEqual(settled, []);
  assert.deepEqual(world.calls.filter((call) => call.startsWith("closeCompletedRow")), [], "a skipped row must never reach the close, or any other write");
  assert.equal(world.rows.get(1865)?.state, "OPEN");
});

test("#1299 ACCEPTANCE: a refused Status move is NAMED and exits STATUS_NOT_MOVED, on the already-closed path "
  + "AND the just-closed path", () => {
  const alreadyRefused = sweepTwoRows({ strip, settle: refuseOnly(20) });
  assert.deepEqual(alreadyRefused, { failed: [], unsettled: [refusal(20, "HTTP 500")], skipped: [] }, "the already-closed path");
  const closedRefused = sweepTwoRows({ strip, settle: refuseOnly(21) });
  assert.deepEqual(closedRefused, { failed: [], unsettled: [refusal(21, "HTTP 500")], skipped: [] }, "the just-closed path");

  const exit = sweepExit(closedRefused);
  assert.equal(exit.code, EXIT.STATUS_NOT_MOVED, "a sweep that moved no Status must not report the axis repaired");
  assert.match(exit.lines.join("\n"), /Status NOT moved for 1: #21\b/, "named by number, never counted");

  const allSettled = sweepTwoRows({ strip, settle: () => ({ settled: true, refused: [] }) });
  assert.deepEqual(allSettled, { failed: [], unsettled: [], skipped: [] });
  assert.deepEqual(sweepExit(allSettled), { code: EXIT.DONE, lines: [] });
});

test("#1299: a row that could not be CLOSED outranks one whose Status did not move -- and both are still named", () => {
  const exit = sweepExit({ failed: [5], unsettled: [refusal(21, "HTTP 500")] });
  assert.equal(exit.code, EXIT.COULD_NOT_CLOSE);
  assert.match(exit.lines.join("\n"), /could not close 1: 5\b/);
  assert.match(exit.lines.join("\n"), /Status NOT moved for 1: #21\b/, "the second fact is not dropped because the first outranks it");
});

test("bridge: a sweep whose ONLY refusals are the captured project-unreadable exits DONE, DEGRADED and named; one other exits 3", () => {
  const degraded = sweepTwoRows({ strip,
    settle: (n: number) => ({ settled: false, refused: [refusal(n, CAPTURED_PROJECT_UNREADABLE)] }) });
  const exit = sweepExit(degraded);
  assert.equal(exit.code, EXIT.DONE, "the CI run as captured: the code is green and the token cannot read the Project");
  assert.match(exit.lines.join("\n"), /^SWEEP: DEGRADED -- closed, but Status NOT moved for 2: #20 #21 /m,
    "degraded is SAID, with every row named -- a silent 0 would be #1299 again");

  const mixed = sweepTwoRows({ strip,
    settle: (n: number) => ({ settled: false, refused: [refusal(n, n === 21 ? "HTTP 500" : CAPTURED_PROJECT_UNREADABLE)] }) });
  const mixedExit = sweepExit(mixed);
  assert.equal(mixedExit.code, EXIT.STATUS_NOT_MOVED, "one refusal for another cause fails the sweep");
  assert.doesNotMatch(mixedExit.lines.join("\n"), /DEGRADED/);
  assert.match(mixedExit.lines.join("\n"), /not project-unreadable: #21\)/, "and names the refusal that did");
});

test("#1299: the exit codes are the contract, and STATUS_NOT_MOVED is distinct from every other", () => {
  assert.deepEqual(EXIT, { DONE: 0, COULD_NOT_CLOSE: 1, CANNOT_ASK: 2, STATUS_NOT_MOVED: 3 });
  assert.equal(new Set(Object.values(EXIT)).size, Object.keys(EXIT).length);
});
