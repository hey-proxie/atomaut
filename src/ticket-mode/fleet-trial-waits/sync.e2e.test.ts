/** module: HEY-558 -- the board registers who waits for a fleet box with a stand-in `fleet` script, and tells the holder of an idle trial box */
import assert from "node:assert/strict";
import { chmodSync, existsSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { markBoardStopping, takingStopBack } from "../pool/board-stop.ts";
import { herdrName } from "../pool/pool.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { poolWorkSettled, releasingAfter, until } from "../pool-settle/pool-settled-fixture.ts";
import { ticketDirectory } from "../ticket-source/ticket-paths.ts";
import { fleetTrialVia } from "./call.ts";
import type { Board, BoardOptions, Stub } from "./sync.e2e.types.ts";

const HALF_MINUTE = 30_000;
const T0 = Date.UTC(2026, 11, 28, 14, 0, 0);
const HOLDER = "NBF-3";
const TEXT = `a11y-worker-10, on your trial (${HOLDER}), has been idle (42 min), and NBF-1 waits for a box. To keep it: fleet trial keep a11y-worker-10 --label ${HOLDER} --for 1h --reason "<why you need it>"`;
const ASK = { id: "ta-1a2b3c4d", holder: HOLDER, box: "a11y-worker-10", toldAt: null, text: TEXT };
const BOXES = ["a11y-worker-9", "a11y-worker-10"];

test("HEY-558: one waiter is registered once a minute, and the holder is typed the text unchanged before the fleet hears it was told", async () => {
  const board = await boardOf({ waits: { "NBF-1": 1 }, asks: [ASK] });
  assert.deepEqual(board.calls(), ["trial wait --label NBF-1 --boxes 1 --json", "trial told ta-1a2b3c4d --json"]);
  assert.deepEqual(board.told(HOLDER), [TEXT]);
  board.stub.asks([]);
  await board.pass();
  assert.equal(board.calls().length, 2, "half a minute on, nothing is called");
  await board.pass();
  assert.deepEqual(board.calls().slice(2), ["trial wait --label NBF-1 --boxes 1 --json"]);
});

test("HEY-558: a wait for named boxes names them, and a change of the boxes is sent at once", async () => {
  const board = await boardOf({ waits: { "NBF-1": BOXES } });
  board.advance(1000);
  board.waitFor("NBF-1", 2);
  await board.pass();
  assert.deepEqual(board.calls(), ["trial wait --label NBF-1 --box a11y-worker-9,a11y-worker-10 --json", "trial wait --label NBF-1 --boxes 2 --json"]);
});

test("HEY-558: two waiters both register, and the question both answers list is typed once and told once", async () => {
  const board = await boardOf({ waits: { "NBF-1": 1, "NBF-2": 1 }, asks: [ASK] });
  assert.deepEqual(board.calls().toSorted((a, b) => a.localeCompare(b)), ["trial told ta-1a2b3c4d --json", "trial wait --label NBF-1 --boxes 1 --json", "trial wait --label NBF-2 --boxes 1 --json"]);
  assert.deepEqual(board.told(HOLDER), [TEXT]);
});

test("HEY-558: a wait that ends is stopped once, after a stop that failed is tried again", async () => {
  const board = await boardOf({ waits: { "NBF-1": 1 } });
  board.stub.set("break-stop");
  board.stub.free();
  await board.passes(4);
  const stops = () => board.calls().filter((call) => call.includes("--stop"));
  assert.ok(stops().length >= 2, `a failed stop is repeated: ${JSON.stringify(board.calls())}`);
  board.stub.clear("break-stop");
  await board.pass();
  const succeeded = stops().length;
  await board.passes(4);
  assert.equal(stops().length, succeeded, "none after it succeeds");
  assert.equal(stops()[0], "trial wait --label NBF-1 --stop --json");
});

test("HEY-558: a holder with no run on the board, or a parked one, is neither typed to nor reported as told", async () => {
  const gone = await boardOf({ waits: { "NBF-1": 1 }, asks: [{ ...ASK, holder: "NBF-9" }] });
  assert.deepEqual(gone.calls(), ["trial wait --label NBF-1 --boxes 1 --json"]);
  const parked = await boardOf({ waits: { "NBF-1": 1 }, parked: true, asks: [ASK] });
  await parked.passes(4);
  assert.deepEqual(parked.told(HOLDER), []);
  assert.ok(parked.calls().every((call) => call.startsWith("trial wait ")), JSON.stringify(parked.calls()));
});

test("HEY-558: a delivery herdr refuses is not reported as told, and the next minute delivers it", async () => {
  const board = await boardOf({ waits: { "NBF-1": 1 }, asks: [ASK], refused: true });
  assert.deepEqual(board.calls(), ["trial wait --label NBF-1 --boxes 1 --json"]);
  board.takePrompts();
  await board.passes(2);
  assert.deepEqual(board.told(HOLDER).slice(-1), [TEXT]);
  assert.deepEqual(board.calls().slice(2), ["trial told ta-1a2b3c4d --json"]);
});

test("HEY-558: when told fails after a delivery, the text is not typed again and told is repeated", async () => {
  const board = await boardOf({ waits: { "NBF-1": 1 }, asks: [ASK], broken: "break-told" });
  board.stub.clear("break-told");
  await board.passes(2);
  assert.deepEqual(board.told(HOLDER), [TEXT]);
  assert.equal(board.calls().filter((call) => call.startsWith("trial told")).length, 2);
});

test("HEY-558: a client that does not know trial is not called again for 10 minutes, and the box wait still wakes its run", async () => {
  const board = await boardOf({ waits: { "NBF-1": 1 }, broken: "older" });
  await board.passes(18);
  assert.equal(board.calls().length, 1);
  board.stub.free();
  await board.passes(1);
  assert.equal(board.calls().length, 1);
  await board.passes(3);
  assert.equal(board.prompts("NBF-1").filter((text) => text.startsWith("What you waited on has finished")).length, 1);
});

test("HEY-558: a client that does not know trial is tried again after 10 minutes", async () => {
  const board = await boardOf({ waits: { "NBF-1": 1 }, broken: "older" });
  await board.passes(19);
  assert.equal(board.calls().length, 1);
  await board.passes(1);
  assert.equal(board.calls().length, 2);
});

test("HEY-558: a client that hangs holds up no pass, and the next pass starts no second sync", async () => {
  const board = await boardOf({ waits: { "NBF-1": 1 }, broken: "hang", settle: false });
  await releasingAfter(() => board.stub.clear("hang"), async () => {
    await until(() => board.calls().length === 1, "the call that hangs");
    board.advance(120_000);
    await board.tick();
    assert.equal(board.calls().length, 1);
  });
  await poolWorkSettled();
});

test("HEY-558: a board told to stop while the client answers types no question into a pane", async () => {
  const board = await boardOf({ waits: { "NBF-1": 1 }, asks: [ASK], broken: "hang", settle: false });
  await takingStopBack(async () => {
    await releasingAfter(() => board.stub.clear("hang"), async () => {
      await until(() => board.calls().length === 1, "the call that hangs");
      markBoardStopping();
    });
    await poolWorkSettled();
  });
  assert.deepEqual(board.told(HOLDER), []);
  assert.equal(board.calls().length, 1);
});

/**
 * The runs of `waits` wrote `working` declaring a box wait and went idle, and {@link HOLDER} is at work (or parked). One pass has registered the waits.
 * @param options what the test sets up
 * @param options.waits the boxes each run waits for, by key
 * @param options.asks the asks the client answers
 * @param options.parked whether the holder waits on a person
 * @param options.refused whether herdr refuses prompts
 * @param options.broken how the client is broken
 * @param options.settle whether the first pass waits for its sync
 */
async function boardOf({ waits, asks = [], parked = false, refused = false, broken, settle = true }: BoardOptions): Promise<Board> {
  let clock = T0;
  const stub = stubClient();
  stub.asks(asks);
  const waiters = Object.keys(waits);
  const keys = [...new Set([...waiters, "NBF-2", HOLDER])];
  const made = poolFixture({ keys, now: () => clock });
  const herdr = { refusing: false };
  const run = (arguments_: string[]) => {
    if (herdr.refusing && arguments_.includes("prompt")) throw new Error("the pane is busy");
    return made.herdr.run(arguments_);
  };
  const pool = made.restart({ codeHost: createFakeCodeHost(), herdr: run, fleetTrial: fleetTrialVia({ command: [stub.script] }), waitSeams: { fleetLeases: async () => stub.leases(), fleetJobStatus: async () => "{}" } });
  const writeOutcome = (key: string, outcome: object) => {
    const file = join(ticketDirectory(made.settings, key), "outcome.json");
    writeFileSync(file, JSON.stringify(outcome));
    utimesSync(file, new Date(clock), new Date(clock));
  };
  const waitFor = (key: string, boxes: number | readonly string[]) => writeOutcome(key, { kind: "working", reason: "waiting for boxes", waitingOn: [{ fleetBoxes: boxes }] });
  const setStatus = (status: string, names: readonly string[]) => {
    for (const key of names) made.status.set(herdrName(key), status);
  };
  await pool.tick();
  setStatus("working", keys);
  await pool.tick();
  if (parked) writeOutcome(HOLDER, { kind: "needs-human", reason: "a key is needed", escalation: "access" });
  if (parked) setStatus("idle", [HOLDER]);
  await pool.tick();
  await poolWorkSettled();
  herdr.refusing = refused;
  if (broken !== undefined) stub.set(broken);
  for (const key of waiters) waitFor(key, waits[key]);
  setStatus("idle", waiters);
  await pool.tick();
  if (settle) await poolWorkSettled();
  const prompts = (key: string) => made.herdr.calls.filter((call) => call.includes("prompt") && call.includes(made.entry(key).pane ?? "no pane")).map((call) => String(call.at(-1)));
  const advance = (ms: number) => { clock += ms; };
  const pass = async () => { advance(HALF_MINUTE); await pool.tick(); await poolWorkSettled(); };
  const passes = async (count: number) => {
    for (let index = 0; index < count; index += 1) await pass();
  };
  const told = (key: string) => prompts(key).filter((text) => text.includes("on your trial"));
  const takePrompts = () => { herdr.refusing = false; };
  return { stub, takePrompts, calls: stub.calls, prompts, told, pass, passes, advance, tick: pool.tick, waitFor };
}

/** A `fleet` that records its arguments, and answers `trial wait` from a file unless a file says it is broken. It lives in a directory that is not on `PATH`. */
function stubClient(): Stub {
  const directory = temporaryDirectory("fleet-trial-stub-");
  const script = join(directory, "fleet");
  writeFileSync(script, `#!/bin/sh
cd "${directory}" || exit 1
echo "$*" >> calls
[ -f older ] && { echo "usage: fleet capture|job|lease|status ..." >&2; exit 2; }
while [ -f hang ]; do sleep 0.05; done
case "$*" in
  *--stop*) [ -f break-stop ] && { echo "control plane unreachable" >&2; exit 2; } ;;
  "trial told"*) [ -f break-told ] && { echo "control plane unreachable" >&2; exit 2; }; exit 0 ;;
esac
cat answer.json
`);
  chmodSync(script, 0o755);
  const at = (name: string) => join(directory, name);
  let isFree = false;
  const stub: Stub = {
    script,
    calls: () => (existsSync(at("calls")) ? readFileSync(at("calls"), "utf8").trim().split("\n") : []),
    asks: (asks) => writeFileSync(at("answer.json"), `> banner\n${JSON.stringify({ ticket: "NBF-1", waiting: true, free: [], asks, unread: null })}\n`),
    set: (name) => writeFileSync(at(name), ""),
    clear: (name) => rmSync(at(name), { force: true }),
    free: () => { isFree = true; },
    leases: () => JSON.stringify({ at: "2026-12-28T14:00:00Z", queue: [], leases: isFree ? [] : BOXES.map((box) => ({ holder: `fleet-jobs:${box}`, kind: "capture", label: "NBF-8", boxes: [box] })), boxes: BOXES.map((box) => ({ box, out: null, trial: null })) }),
  };
  stub.asks([]);
  return stub;
}
