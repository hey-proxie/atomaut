// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the reader over facts in memory, and the sweep over a temporary state directory with the in-memory code host
/** HEY-42: the board's `loop-hour` watch, from its spec to the sweep that closes A11-282's check. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import { loopMinutesPath } from "../instance-health/loop-minutes.ts";
import { pageDrawsPath } from "../page-reports/page-draws-file.ts";
import { EVIDENCE_CHARS, type CheckRecord, type ChecksFile } from "./checks.ts";
import { describeObserve, parseObserve, watchWindows, type ObserveFacts, type ObserveSpec } from "./observe.ts";
import { hourOf, MINUTE, NOW, readAt } from "./loop-hour-fixture.ts";
import type { LoopReadings } from "./loop-hour.types.ts";
import { afterMergeChecksPath, loadChecks, saveChecks } from "./store.ts";
import { syncAfterMergeChecks } from "./sweep.ts";

const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const ID = "A11-282#1";

const spec = (window = "7d"): ObserveSpec => {
  const parsed = parseObserve("loop-hour", { pass: "present", window });
  assert.ok(typeof parsed === "object", String(parsed));
  return parsed;
};

/** A watched check whose window began `began` before {@link NOW}. */
function watched(began = 2 * HOUR): ChecksFile {
  const check: CheckRecord = { id: ID, key: "A11-282", url: null, line: "a line", owner: null, runner: "board", listedAt: 1, state: "open", observe: { spec: spec(), from: NOW - began, began: NOW - began } };
  return { checks: { [ID]: check } };
}

const factsOf = (readings: LoopReadings | null): ObserveFacts => ({ dependencyTickets: {}, queue: { entries: [] }, reviewOn: () => null, loopReadings: () => readings });

const look = (file: ChecksFile, readings: LoopReadings | null): CheckRecord => watchWindows(file, factsOf(readings), NOW).checks[ID];

const gap = () => hourOf({ minute: (ago, line) => (ago < 12 ? { ...line, live: 0 } : line) });

test("the spec passes on something present, over a window of an hour or more, and takes no argument", () => {
  assert.deepEqual(spec("1h"), { kind: "loop-hour", pass: "present", windowMs: HOUR });
  assert.match(String(parseObserve("loop-hour", { pass: "absent", window: "7d" })), /needs `Pass: present`/);
  assert.match(String(parseObserve("loop-hour", { pass: "present", window: "30m" })), /shorter than 1h/);
  assert.match(String(parseObserve("loop-hour now", { pass: "present", window: "7d" })), /is not `loop-hour`/);
  assert.equal(describeObserve(spec()), "decided hour of the event loop and page reads within 7 d");
});

test("the check is kept until an hour of its window has passed, whatever the readings say", () => {
  assert.equal(look(watched(HOUR - 1), hourOf()).state, "open");
  assert.equal(look(watched(HOUR), hourOf()).state, "passed");
});

test("a decided pass closes the check with the p99 and every page's figure, on one line that is not cut", () => {
  const slow = hourOf({ minute: (ago, line) => ({ ...line, boardHourP99Ms: 99.9, reads: Object.fromEntries(Object.keys(line.reads).map((path) => [path, [199.9]])) }) });
  const check = look(watched(), slow);
  assert.deepEqual([check.state, check.closedBy], ["passed", "board"]);
  assert.match(check.result ?? "", /p99 99\.9 ms.*Tickets 199\.9, Runs 199\.9.*Plugins 199\.9$/);
  assert.ok((check.result ?? "").length <= EVIDENCE_CHARS);
});

test("a decided fail closes the check failed with the reading that failed", () => {
  const check = look(watched(), hourOf({ minute: readAt(5, "/api/plugins", 1800) }));
  assert.deepEqual([check.state, check.closedBy], ["failed", "board"]);
  assert.match(check.result ?? "", /navigation failed: .*\/api\/plugins p99 1\.8 s/);
});

test("an hour with a gap leaves the check open with the reason on its watch, which is written once", () => {
  const file = watchWindows(watched(), factsOf(gap()), NOW);
  assert.deepEqual([file.checks[ID].state, file.checks[ID].observe?.undecided], ["open", "no live run for 12 minutes"]);
  const gapFacts = factsOf(gap());
  assert.equal(watchWindows(file, gapFacts, NOW), file);
});

test("a window that closes with nothing decided hands the check to an agent with the last reason", () => {
  const check = look(watched(7 * DAY), gap());
  assert.deepEqual([check.state, check.runner, check.handedOff], ["open", "agent", "the window of 7 d closed and the board could not decide it: no live run for 12 minutes"]);
});

test("readings that cannot be read keep the check, and are never a pass", () => {
  const check = look(watched(), null);
  assert.deepEqual([check.state, check.observe?.undecided], ["open", "the instance's minute record and draw reports could not be read"]);
});

/** The sweep over a temporary state directory whose checks file holds A11-282's check as it was parked, with no run of the ticket on the queue. */
function world() {
  const stateDirectory = temporaryDirectory("loop-hour-sweep-");
  const clock = { at: NOW - HOUR };
  const queue = { entries: [] };
  const store = { get: () => queue as unknown as Queue, set: (next: Queue) => { Object.assign(queue, next); } };
  const context = { settings: { stateDir: stateDirectory, plan: String.raw`-plan-[^/]*\.md$`, writer: null }, store, source: { comment: async () => undefined }, codeHost: createFakeCodeHost(), now: () => clock.at, hook: { bin: "/tool/src/bin.ts" } } as never;
  const path = afterMergeChecksPath(stateDirectory);
  saveChecks(path, { checks: { [ID]: { id: ID, key: "A11-282", url: null, line: "Chairman session: the p99 is under 100 ms.", owner: "Chairman session", runner: "agent", listedAt: NOW - DAY, state: "open", needs: { capability: "board-key", why: "no key" } } } });
  return { stateDir: stateDirectory, clock, sweep: () => syncAfterMergeChecks(context), check: () => loadChecks(path).checks[ID] };
}

/** One JSON line for each value of `values`. */
const linesOf = (values: readonly unknown[]): string => values.map((value) => `${JSON.stringify(value)}\n`).join("");

/** Writes the `minutes` and the `draws` where the instance and the page service keep theirs under `stateDirectory`. */
function record(stateDirectory: string, { minutes, draws }: LoopReadings): void {
  mkdirSync(dirname(pageDrawsPath(stateDirectory)), { recursive: true });
  writeFileSync(loopMinutesPath(stateDirectory), linesOf(minutes));
  writeFileSync(pageDrawsPath(stateDirectory), linesOf(draws));
}

test("the sweep takes A11-282's parked check on, and passes it once an hour of the instance's readings decides it", async () => {
  const board = world();
  await board.sweep();
  assert.deepEqual([board.check().runner, board.check().state, board.check().needs], ["board", "open", undefined]);
  record(board.stateDir, hourOf());
  board.clock.at = NOW;
  await board.sweep();
  assert.deepEqual([board.check().state, board.check().closedBy], ["passed", "board"]);
  assert.match(board.check().result ?? "", /loop passed: highest 1-hour event-loop p99 30 ms/);
});
