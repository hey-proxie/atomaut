// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the fleet client is a fake in memory and the state is a temporary directory; nothing is spawned
import { test } from "node:test";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { boardSignalItems } from "../../mcp/attention/board-signal-items.ts";
import { loadSignals, setSignals } from "../board-signals/store.ts";
import type { BoardSignal } from "../board-signals/store.types.ts";
import { FleetClientAbsent } from "./read.ts";
import { FAILING_FOR_MS, READ_EVERY_MS, RECORD_TARGET, spanOf, syncFleetBoxes } from "./sweep.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import assert from "node:assert/strict";

const NOW = Date.parse("2026-12-19T12:00:00.000Z");
const HOUR = 60 * 60 * 1000;
const ago = (hours: number): string => new Date(NOW - hours * HOUR).toISOString();
const record = (...boxAlerts: unknown[]): string => JSON.stringify({ boxAlerts });
const TWO_BOXES = record({ box: 2, condition: "unreachable", since: ago(50) }, { box: "11", condition: "off-build", since: ago(3) });

/** Assert that a read answering `bad` after a good one leaves the good list and says one line. */
async function assertStands(bad: string | Error): Promise<void> {
  const board = boardOver();
  await board.sweep();
  const before = board.listed();
  board.board.answer = bad;
  board.clock.ms += READ_EVERY_MS;
  await board.sweep();
  assert.deepEqual(board.listed(), before, String(bad));
  assert.equal(board.said.length, 1, String(bad));
  assert.match(board.said[0], /^fleet boxes: .+; what was listed stands until the next read$/);
}

/** A board whose fleet client answers `answer` (a string it prints, or an Error it fails with), on a clock a test moves; every call and every line said is kept. */
function boardOver(answer: string | Error = TWO_BOXES) {
  const directory = temporaryDirectory("fleet-boxes-");
  const clock = { ms: NOW };
  const board = { answer, calls: 0 };
  const said: string[] = [];
  const context = { settings: { stateDir: directory, fleetCommand: ["fleet"] }, now: () => clock.ms } as unknown as PoolContext;
  const reads = { fleetStatus: async () => { board.calls += 1; if (Error.isError(board.answer)) throw board.answer; return board.answer; }, say: (line: string) => { said.push(line); } };
  return { dir: directory, clock, said, board, ctx: context, sweep: () => syncFleetBoxes(context, reads), listed: () => loadSignals(directory) };
}

test("HEY-209: a record of box 2 off the network for 50 h and box 11 off the build for 3 h is two needs-you signals, and needs_attention lists them", async () => {
  const board = boardOver();
  await board.sweep();
  assert.deepEqual(board.listed(), [
    { kind: "needs-you", key: null, target: "fleet-box:11", since: NOW - 3 * HOUR, reason: "fleet box 11 has been ready but off the fleet's build for 3 h", act: "converge: converge box 11 onto the fleet's current build from the control plane; this item closes at the first hourly read after it is on the build" },
    { kind: "needs-you", key: null, target: "fleet-box:2", since: NOW - 50 * HOUR, reason: "fleet box 2 has been off the network for 2 d 2 h", act: "power/network: check that box 2 is powered on and on the network (power, cable, switch port); this item closes at the first hourly read after the control plane reaches it again" },
  ]);
  assert.equal(boardSignalItems(board.listed()).length, 2);
});

test("a box that another check than the build sweep listed is said in that check's words, and is not sent to be converged", async () => {
  const board = boardOver(record({ box: "15", condition: "off-build", since: ago(4), check: "freeze", reason: "not frozen: a lever did\n not hold" }));
  await board.sweep();
  const [{ reason, act = "" }] = board.listed();
  assert.equal(reason, "the control plane's freeze check has failed on 15 for 4 h: not frozen: a lever did not hold");
  assert.match(act, /^freeze: fix what the check says of 15.*converging the build does not clear it/);
});

test("a box the build sweep listed, or whose check gives no words, is still one to converge", async () => {
  const listed = { condition: "off-build", since: ago(3) };
  const board = boardOver(record({ box: "11", ...listed, check: "sweep", reason: "converge it" }, { box: "12", ...listed, check: "drift", reason: " " }));
  await board.sweep();
  assert.deepEqual(board.listed().map(({ reason }) => reason), ["11", "12"].map((box) => `fleet box ${box} has been ready but off the fleet's build for 3 h`));
});

test("HEY-209: the record is read once an hour, not at every refresh", async () => {
  const board = boardOver();
  await board.sweep();
  board.clock.ms += READ_EVERY_MS - 1;
  await board.sweep();
  assert.equal(board.board.calls, 1);
  board.clock.ms += 1;
  await board.sweep();
  assert.equal(board.board.calls, 2);
});

test("HEY-209: a box the next record no longer lists is no longer listed, and the other's signal is unchanged in its start", async () => {
  const board = boardOver();
  await board.sweep();
  board.board.answer = record({ box: "11", condition: "off-build", since: ago(3) });
  board.clock.ms += READ_EVERY_MS;
  await board.sweep();
  assert.deepEqual(board.listed().map(({ target, since }) => [target, since]), [["fleet-box:11", NOW - 3 * HOUR]]);
});

test("HEY-209: a box listed as both unreachable and off-build is one signal, the unreachable one", async () => {
  const board = boardOver(record({ box: 5, condition: "off-build", since: ago(9) }, { box: 5, condition: "unreachable", since: ago(30) }));
  await board.sweep();
  assert.deepEqual(board.listed().map(({ target, reason }) => [target, reason]), [["fleet-box:5", "fleet box 5 has been off the network for 30 h"]]);
});

test("HEY-209: a malformed entry is left out and said once; the rest are listed", async () => {
  const malformed = record({ box: 3, condition: "asleep", since: ago(1) }, { box: "", condition: "unreachable", since: ago(1) }, { box: 4, condition: "unreachable", since: "never" }, { box: 2, condition: "unreachable", since: Date.parse(ago(26)) });
  const board = boardOver(malformed);
  await board.sweep();
  assert.deepEqual(board.listed().map(({ target, reason }) => [target, reason]), [["fleet-box:2", "fleet box 2 has been off the network for 26 h"]]);
  assert.equal(board.said.length, 1);
  assert.match(board.said[0], /^fleet boxes: left out 3 malformed entries/);
});

test("HEY-209: a client that fails, or prints JSON without boxAlerts or no JSON, leaves the earlier signals and says one fleet boxes line", async () => {
  for (const bad of [new Error("fleet status failed: control plane down"), '{"jobs":[]}', "not json at all"]) await assertStands(bad);
});

test("HEY-209: reads that fail for 24 h add the record signal beside the last good list, and the next good read removes it", async () => {
  const board = boardOver();
  await board.sweep();
  board.board.answer = new Error("fleet status failed: control plane down");
  board.clock.ms += FAILING_FOR_MS - HOUR;
  await board.sweep();
  assert.deepEqual(board.listed().map(({ target }) => target), ["fleet-box:11", "fleet-box:2"], "not yet 24 h");
  board.clock.ms += HOUR;
  await board.sweep();
  const [boxA, boxB, failing] = board.listed();
  assert.deepEqual([boxA.target, boxB.target, failing.target], ["fleet-box:11", "fleet-box:2", RECORD_TARGET]);
  assert.equal(failing.kind, "needs-you");
  assert.equal(failing.reason, "the fleet's box record could not be read for 24 h: fleet status failed: control plane down");
  board.board.answer = TWO_BOXES;
  board.clock.ms += READ_EVERY_MS;
  await board.sweep();
  assert.deepEqual(board.listed().map(({ target }) => target), ["fleet-box:11", "fleet-box:2"]);
});

test("HEY-209: with no good read since the board started, 24 h of failed reads list the record signal alone", async () => {
  const board = boardOver(new Error("boom"));
  await board.sweep();
  assert.deepEqual(board.listed(), []);
  board.clock.ms += FAILING_FOR_MS;
  await board.sweep();
  assert.deepEqual(board.listed().map(({ target, since }) => [target, since]), [[RECORD_TARGET, NOW]]);
});

test("HEY-209: a host with no fleet client lists nothing and says so once per board start, not hourly, and never raises the record signal", async () => {
  const board = boardOver(new FleetClientAbsent("fleet is not on this host"));
  for (let hour = 0; hour < 30; hour += 1) { await board.sweep(); board.clock.ms += READ_EVERY_MS; }
  assert.deepEqual(board.listed(), []);
  assert.deepEqual(board.said, ["fleet boxes: this host has no fleet client, so no box is listed"]);
});

test("HEY-209: a client that goes absent after a good read clears the boxes it listed, and says so once", async () => {
  const board = boardOver();
  await board.sweep();
  assert.equal(board.listed().length, 2);
  board.board.answer = new FleetClientAbsent("fleet is not on this host");
  board.clock.ms += READ_EVERY_MS;
  await board.sweep();
  assert.deepEqual(board.listed(), []);
  assert.deepEqual(board.said, ["fleet boxes: this host has no fleet client, so no box is listed"]);
});

test("HEY-209: another source's signals are kept beside the fleet boxes'", async () => {
  const board = boardOver();
  const other: BoardSignal = { kind: "tracker-full", key: null, reason: "the tracker is full", since: 1, act: "archive" };
  setSignals(board.dir, "tracker-upkeep", [other]);
  await board.sweep();
  assert.deepEqual(board.listed().map(({ kind }) => kind), ["tracker-full", "needs-you", "needs-you"]);
});

test("HEY-209: a span is hours under 48 h, and days and hours from 48 h", () => {
  assert.deepEqual([0, 3 * HOUR, 47 * HOUR + 59 * 60_000, 48 * HOUR, 50 * HOUR, 5 * 24 * HOUR + HOUR, -HOUR].map(spanOf), ["0 h", "3 h", "47 h", "2 d 0 h", "2 d 2 h", "5 d 1 h", "0 h"]);
});
