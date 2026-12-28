import assert from "node:assert/strict";
import { test } from "node:test";

import { withoutKeys } from "../../lib/values/without-keys.ts";
import type { Entry as DependencyEntry } from "../dependency-updates/filed.types.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { RunEvent } from "../queue/run-log.types.ts";
import type { CheckRecord, ChecksFile } from "./checks.ts";
import { emptyChecks, EVIDENCE_CHARS } from "./checks.ts";
import type { WakeRunEvent } from "./observe.test.types.ts";
import { closeObserved, filedKeys, isSweepWatched, observed, observedChecks, withFiledBaselines } from "./observe/event-checks.ts";
import { parseObserve } from "./observe/spec-parsing.ts";
import type { ObserveFacts, ObserveSpec } from "./observe/watch-model.types.ts";
import { watchStep } from "./observe/window-steps.ts";

const LISTED = 10_000;
const PULL = "https://github.com/a11ign/lab/pull/12";

/**
 * An open board check watching for `spec` from {@link LISTED}, with the dependency sweep's filed keys then, when given.
 * @param spec what the check watches for
 * @param filed the dependency sweep's filed keys when the check was listed
 */
const watching = (spec: ObserveSpec, filed?: readonly string[]): CheckRecord => ({
  id: "A11-260#1", key: "A11-260", url: null, line: "the check", owner: null, runner: "board", observe: { spec, from: LISTED, ...(filed !== undefined && { filed }) }, listedAt: LISTED, state: "open",
});

/**
 * Facts with nothing in them but what `over` gives.
 * @param over the facts to set
 */
const facts = (over: Partial<ObserveFacts> = {}): ObserveFacts => ({ dependencyTickets: {}, queue: { entries: [] }, reviewOn: () => null, ...over });
const filedTicket = (ticket: string): DependencyEntry => ({ state: "filed", ticket, queue: true, queued: true });
const runLog = (logs: Record<string, readonly RunEvent[]>): Pick<Queue, "entries" | "runLog"> => ({ entries: [], runLog: logs });
/** What `check` says observed in the queue `queue`. */
const observedIn = (check: CheckRecord, queue: Pick<Queue, "entries" | "runLog">) => observed(check, facts({ queue }));
/** What `check` says observed when the run log is `runs`. */
const observedRuns = (check: CheckRecord, runs: Record<string, readonly RunEvent[]>) => observedIn(check, runLog(runs));
/**
 * A `wake` event of a run's log: a finished fleet job's prompt, taken by herdr after the board began to watch, unless `over` says otherwise.
 * @param over the fields that differ from the default event
 */
const wakeEvent = (over: Partial<WakeRunEvent> = {}): RunEvent => ({ kind: "wake", at: LISTED + 5, why: "finished", wait: "fleetJob fj-1", accepted: true, ...over });
const merged = (url: string, at: number): RunEvent => ({ kind: "merged", url, at });
/**
 * A queue whose one run is ticket `A11-275`, its worker woken at `at` for `why` on a fleet job wait.
 * @param at when the worker was woken
 * @param why why the worker was woken
 */
const woken = (at: number, why: "finished" | "failed" | "late" = "finished") => ({
  entries: [{ ticket: { key: "A11-275" }, working: { reason: "waiting", at: 0, waits: [{ kind: "fleetJob", id: "fj-1" }], ended: [{ kind: "fleetJob", id: "fj-1" }], woke: { at, why } } }],
}) as unknown as Pick<Queue, "entries" | "runLog">;

test("A11-277: a ticket the dependency sweep files after the board began to watch passes the check, and one filed already does not", () => {
  const before = { "a11ign/atomaut:typescript@6": filedTicket("A11-90") };
  const check = watching({ kind: "sweep-ticket" }, filedKeys(before));
  assert.equal(observed(check, facts({ dependencyTickets: before })), null, "an already-filed ticket does not pass it");
  const after = { ...before, "a11ign/atomaut:typescript@7": filedTicket("A11-301"), "a11ign/lab:vite@8": { state: "requested", writerRun: "w-1", at: 1, attempts: 0 } as const };
  assert.equal(observed(check, facts({ dependencyTickets: after })), "A11-301 filed by the dependency sweep for a11ign/atomaut:typescript@7");
  assert.equal(observed(watching({ kind: "sweep-ticket" }), facts({ dependencyTickets: after })), null, "no check passes before its baseline is recorded");
});

test("A11-277: a sweep-ticket check for one package passes only on that package's ticket", () => {
  const check = watching({ kind: "sweep-ticket", scope: "a11ign/atomaut:TypeScript" }, []);
  const eslintFiled = { "a11ign/atomaut:typescript-eslint@9": filedTicket("A11-302") };
  assert.equal(observed(check, facts({ dependencyTickets: eslintFiled })), null, "a package whose name only starts the same");
  const typescriptFiled = { "a11ign/atomaut:typescript@7": filedTicket("A11-301") };
  assert.equal(observed(check, facts({ dependencyTickets: typescriptFiled })), "A11-301 filed by the dependency sweep for a11ign/atomaut:typescript@7");
});

test("A11-277: a review on the named pull request's head passes the check; none, or another pull request's, does not", () => {
  const check = watching({ kind: "review", url: PULL });
  assert.equal(observed(check, facts()), null);
  assert.equal(observed(check, facts({ reviewOn: (url) => (url === PULL ? null : "APPROVED") })), null, "another pull request's review");
  assert.equal(observed(check, facts({ reviewOn: (url) => (url === PULL ? "CHANGES_REQUESTED" : null) })), `review CHANGES_REQUESTED on ${PULL}`);
});

test("A11-277: a merge in the repository on a run with no person's action passes the check; a merge on a run a person answered, or before the board watched, does not", () => {
  const check = watching({ kind: "queue-merge", repository: "a11ign/agent-org" });
  const ours = "https://github.com/a11ign/agent-org/pull/1920";
  assert.equal(observedRuns(check, { "A11-270": [merged(ours, LISTED - 1)] }), null, "a merge before the board began to watch");
  assert.equal(observedRuns(check, { "A11-270": [merged("https://github.com/a11ign/lab/pull/40", LISTED + 1)] }), null, "a merge in another repository");
  for (const person of [{ kind: "answered", by: "answer", at: 1 }, { kind: "answered", by: "terminal", at: 1 }, { kind: "round", cause: "talk", reason: null, at: 1 }, { kind: "round", cause: "asked", reason: null, at: 1 }, { kind: "pane-input", by: "person", sent: "keys esc", at: 1 }] as const) {
    assert.equal(observedRuns(check, { "A11-270": [person, merged(ours, LISTED + 1)] }), null, `a run with ${person.kind} ${"by" in person ? person.by : person.cause}`);
  }
  const board = { kind: "round", cause: "feedback", reason: "red checks", at: 1 } as const;
  assert.equal(observedRuns(check, { "A11-270": [board, merged(ours, LISTED + 1)] }), "a11ign/agent-org #1920 merged with no person (run A11-270)", "a round the board started is no person's");
  const typed = { kind: "pane-input", by: "board", sent: "text the host's memory is short", at: 1 } as const;
  assert.equal(observedRuns(check, { "A11-270": [typed, merged(ours, LISTED + 1)] }), "a11ign/agent-org #1920 merged with no person (run A11-270)", "a line the board typed is no person's (HEY-141)");
});

/** A board whose one run was woken after the watch began, on `item`. */
const wokenOn = (item: object) => {
  const board = woken(LISTED + 5);
  const [entry] = board.entries;
  return { entries: [{ ...entry, working: { ...entry?.working, ended: [item] } }] } as typeof board;
};

test("A11-277: the board waking a worker on its finished or failed wait after it began to watch passes the check; a late wake, an earlier one, or another kind of wait does not", () => {
  assert.equal(observedIn(watching({ kind: "wake" }), woken(LISTED + 5)), "A11-275 woken by the board on fleet job fj-1");
  assert.equal(observedIn(watching({ kind: "wake", wait: "fleetJob" }), woken(LISTED + 5, "failed")), "A11-275 woken by the board on fleet job fj-1");
  assert.equal(observedIn(watching({ kind: "wake" }), woken(LISTED - 5)), null, "a wake from before the board watched");
  assert.equal(observedIn(watching({ kind: "wake" }), woken(LISTED + 5, "late")), null, "a wait that passed its deadline is no wake on an event");
  assert.equal(observedIn(watching({ kind: "wake", wait: "ciRun" }), woken(LISTED + 5)), null, "a wake on another kind of wait");
});

test("A11-277: a check not open, or not watched, is never passed by the board, and evidence is cut to the length a close takes", () => {
  const review = watching({ kind: "review", url: PULL });
  const seen = facts({ reviewOn: () => "APPROVED" });
  assert.equal(observed({ ...review, state: "failed" }, seen), null);
  const unwatched = withoutKeys(review, "observe");
  assert.equal(observed(unwatched, seen), null);
  const long = watching({ kind: "review", url: `https://github.com/a11ign/lab/pull/${"1".repeat(EVIDENCE_CHARS)}` });
  assert.equal(observed(long, seen)?.length, EVIDENCE_CHARS);
});

test("A11-277: the board closes each check it saw passed, by the board, with its evidence, and leaves a check closed meanwhile as it was", () => {
  const file: ChecksFile = { checks: { "A11-260#1": watching({ kind: "review", url: PULL }), "A11-261#1": { ...watching({ kind: "wake" }), id: "A11-261#1", key: "A11-261" } } };
  const passes = observedChecks(file, facts({ reviewOn: () => "APPROVED" }));
  assert.deepEqual(passes, [{ id: "A11-260#1", evidence: `review APPROVED on ${PULL}` }]);
  const closed = closeObserved(file, passes, 20_000).checks["A11-260#1"];
  assert.deepEqual([closed.state, closed.result, closed.closedBy, closed.closedAt], ["passed", `review APPROVED on ${PULL}`, "board", 20_000]);
  const meanwhile: ChecksFile = { checks: { ...file.checks, "A11-260#1": { ...file.checks["A11-260#1"], state: "failed", result: "a person saw it fail", closedBy: "person", closedAt: 15_000 } } };
  assert.equal(closeObserved(meanwhile, passes, 20_000).checks["A11-260#1"].state, "failed");
});

test("A11-277: the dependency sweep's filed keys are recorded once on each open sweep-ticket check, and only such a check needs the file read", () => {
  const sweep = watching({ kind: "sweep-ticket" });
  const file: ChecksFile = { checks: { [sweep.id]: sweep, "A11-261#1": { ...watching({ kind: "wake" }), id: "A11-261#1" } } };
  assert.equal(isSweepWatched(file), true);
  assert.equal(isSweepWatched({ checks: { "A11-261#1": file.checks["A11-261#1"] } }), false);
  assert.equal(isSweepWatched(emptyChecks()), false);
  const recorded = withFiledBaselines(file, ["a:b@1"]);
  assert.deepEqual(recorded.checks[sweep.id].observe?.filed, ["a:b@1"]);
  assert.equal(recorded.checks["A11-261#1"], file.checks["A11-261#1"], "a check that watches something else is untouched");
  assert.equal(withFiledBaselines(recorded, ["a:b@1", "a:b@2"]), recorded, "a recorded baseline is never moved on");
});

test("HEY-43: an accepted `wake` event in the log passes the check of a run whose card is gone; a refused one, a late one and one from before the board watched do not", () => {
  assert.equal(observedRuns(watching({ kind: "wake" }), { "A11-275": [wakeEvent()] }), "A11-275 woken by the board on fleetJob fj-1 (finished)");
  assert.equal(observedRuns(watching({ kind: "wake" }), { "A11-275": [wakeEvent({ accepted: false, refusal: "busy" })] }), null, "a prompt herdr refused woke nobody");
  assert.equal(observedRuns(watching({ kind: "wake" }), { "A11-275": [wakeEvent({ why: "late" })] }), null, "a wait that passed its deadline is no wake on an event");
  assert.equal(observedRuns(watching({ kind: "wake" }), { "A11-275": [wakeEvent({ at: LISTED - 5 })] }), null, "a wake from before the board watched");
});

test("HEY-43: a `wake` check of one kind of wait reads each item of a logged wake, by its first word", () => {
  const logged = facts({ queue: runLog({ "A11-275": [wakeEvent({ wait: "fleetJob fj-1; ciRun a11ign/lab#9" })] }) });
  for (const wait of ["fleetJob", "ciRun"] as const) assert.match(observed(watching({ kind: "wake", wait }), logged) ?? "", /^A11-275 woken/);
  assert.equal(observed(watching({ kind: "wake", wait: "ticket" }), logged), null, "a wake on another kind of wait");
});

test("HEY-43: a failed wake on items of two kinds does not say which failed, so it passes a check of any wait and of neither kind", () => {
  const mixed = facts({ queue: runLog({ "A11-275": [wakeEvent({ why: "failed", wait: "fleetJob fj-1; ciRun a11ign/lab#9" })] }) });
  assert.match(observed(watching({ kind: "wake" }), mixed) ?? "", /^A11-275 woken .*\(failed\)$/);
  for (const wait of ["fleetJob", "ciRun"] as const) assert.equal(observed(watching({ kind: "wake", wait }), mixed), null, wait);
  const alike = facts({ queue: runLog({ "A11-275": [wakeEvent({ why: "failed", wait: "ciRun a11ign/lab#8; ciRun a11ign/lab#9" })] }) });
  assert.match(observed(watching({ kind: "wake", wait: "ciRun" }), alike) ?? "", /^A11-275 woken/);
});

test("HEY-43: a check may watch the run log for `wake` events", () => {
  assert.deepEqual(parseObserve("run-log wake", { pass: "present", window: "7d" }), { kind: "run-log", event: "wake", pass: "present", windowMs: 7 * 24 * 60 * 60_000 });
});

test("HEY-196: a check may watch the run log for a dropped round, by its cause", () => {
  const spec = parseObserve("run-log round-dropped decisions", { pass: "present", window: "7d" });
  assert.deepEqual(spec, { kind: "run-log", event: "round-dropped", match: "decisions", pass: "present", windowMs: 7 * 24 * 60 * 60_000 });
  const dropped: RunEvent = { kind: "round-dropped", at: LISTED + 20, cause: "decisions", reason: "the Decisions changed" };
  const step = (event: RunEvent) => watchStep(watching(spec as ObserveSpec), facts({ queue: runLog({ "A11-254": [event] }) }), LISTED + 10);
  const sighted = step(dropped);
  assert.ok(sighted !== null && "close" in sighted && sighted.close.result === "passed" && sighted.close.evidence.includes("A11-254: round-dropped decisions"), JSON.stringify(sighted));
  const other = step({ ...dropped, cause: "feedback", reason: "lint is red" });
  assert.ok(other === null || !("close" in other), "a round dropped for another cause is not a Decisions drop");
});

test("HEY-532: a `fleetFree` wake check is met by a wait for the whole fleet and not by a box wait, on the note and in the log", () => {
  const spec = watching({ kind: "wake", wait: "fleetFree" });
  const logged = (wait: string) => observedRuns(spec, { "A11-275": [wakeEvent({ wait })] });
  assert.match(logged("fleetFree") ?? "", /^A11-275 woken/);
  assert.equal(logged("fleetBoxes 1"), null);
  const noted = (item: object) => observedIn(spec, wokenOn(item));
  assert.match(noted({ kind: "fleetFree" }) ?? "", /^A11-275 woken/);
  assert.equal(noted({ kind: "fleetFree", boxes: 1 }), null);
});
