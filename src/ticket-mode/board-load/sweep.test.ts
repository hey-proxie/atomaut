// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- a state file in a temporary directory; nothing is spawned
/** HEY-274: the `board-load` item is listed past each limit, says the figure, keeps when it began, and goes when the figures are back under */
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";
import { testEach } from "../../lib/test-each.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { boardSignalsPath, loadSignals } from "../board-signals/store.ts";
import type { BoardLoadView, LoadMinute } from "./board-load.types.ts";
import type { LoadCase, LoadState } from "./sweep.types.ts";
import { BLOCK_LIMIT_MS, overLimits, STALL_LISTED_MS, WRITES_LIMIT } from "./signals.ts";
import { syncBoardLoad } from "./sweep.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";

const minute = (over: Partial<LoadMinute> = {}): LoadMinute => ({ endedAt: 0, writtenBytes: 0, blockMs: 0, ...over });

/** Five minutes, each written as `bytes`. */
const writing = (...bytes: (number | null)[]): BoardLoadView => ({ minutes: bytes.map((writtenBytes) => minute({ writtenBytes })), share: null, ownStalls: [] });

/** Five minutes, each with a longest block as `blocks`. */
const blocked = (...blocks: number[]): BoardLoadView => ({ minutes: blocks.map((blockMs) => minute({ blockMs })), share: null, ownStalls: [] });

const LIMIT = WRITES_LIMIT;

testEach("which figures are past a limit", [
  { name: "a mean at the limit of 1 MB/s is not", load: writing(LIMIT, LIMIT, LIMIT, LIMIT, LIMIT), targets: [] },
  { name: "a mean over it is", load: writing(LIMIT, LIMIT, LIMIT, LIMIT, LIMIT + 5), targets: ["board-load:writes"] },
  { name: "one heavy minute in five is not, when the mean is under", load: writing(LIMIT * 4, 0, 0, 0, 0), targets: [] },
  { name: "fewer than five minutes are not judged", load: writing(LIMIT * 9, LIMIT * 9), targets: [] },
  { name: "a host whose writes cannot be read is not judged", load: writing(null, null, null, null, null), targets: [] },
  { name: "one minute with a block of 2 s is not", load: blocked(BLOCK_LIMIT_MS, 0, 0, 0, BLOCK_LIMIT_MS - 1), targets: [] },
  { name: "two are", load: blocked(BLOCK_LIMIT_MS, 0, 0, 0, BLOCK_LIMIT_MS), targets: ["board-load:block"] },
  { name: "a stall the board caused is, until five minutes after it was last seen", load: { ...blocked(), ownStalls: [{ at: 1_000_000 - STALL_LISTED_MS, on: "io", share: 0.62 }] }, targets: ["board-load:own-io"] },
  { name: "one seen longer ago is not", load: { ...blocked(), ownStalls: [{ at: 999_999 - STALL_LISTED_MS, on: "cpu", share: 0.62 }] }, targets: [] },
] satisfies LoadCase[], ({ load, targets }) => {
  assert.deepEqual(overLimits(load, 1_000_000).map(({ target }) => target), targets);
});

test("each item says the figure, its limit or its share, and what to read", () => {
  const load = { minutes: [1, 2, 3, 4, 5].map(() => minute({ writtenBytes: 75_000_000, blockMs: 4_213 })), share: null, ownStalls: [{ at: 0, on: "io" as const, share: 0.62 }] };
  assert.deepEqual(overLimits(load, 0).map(({ reason }) => reason), [
    "the board writes 75.0 MB a minute over the last 5, past its limit of 60.0 MB",
    "the board's loop was held for 4.2 s at the longest, and for 2.0 s or more in 5 of the last 5 minutes",
    "the board was the main cause of the host's disk pressure in the last 5 minutes, with 62% of the disk's writes: that pressure holds no start",
  ]);
  assert.ok(overLimits(load, 0).every(({ act }) => act.includes("GET /api/health")));
});

/** A board in a directory of its own, whose load and clock a test moves. */
function board() {
  const state: LoadState = { load: blocked(), now: 1_000 };
  const stateDirectory = temporaryDirectory("board-load-");
  const context = { settings: { stateDir: stateDirectory }, now: () => state.now, deps: { boardLoad: () => state.load } } as unknown as PoolContext;
  return { state, stateDirectory, sync: () => { syncBoardLoad(context); return loadSignals(stateDirectory); } };
}

test("the item stands since it was first found, and goes when the figures are back under their limits", () => {
  const { state, sync } = board();
  state.load = blocked(3_000, 3_000);
  assert.deepEqual(sync().map(({ kind, key, since }) => [kind, key, since]), [["board-load", null, 1_000]]);
  Object.assign(state, { now: 121_000, load: blocked(3_000, 3_000, 5_000) });
  assert.deepEqual(sync().map(({ since }) => since), [1_000]);
  state.load = blocked(0, 0);
  assert.deepEqual(sync(), []);
});

test("nothing is written while nothing is listed, nor by a board that does not measure itself", () => {
  const { state, stateDirectory, sync } = board();
  sync();
  state.load = undefined;
  sync();
  assert.equal(existsSync(boardSignalsPath(stateDirectory)), false);
});
