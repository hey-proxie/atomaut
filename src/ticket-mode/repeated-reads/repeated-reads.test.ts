// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- a clock, a ledger of calls and a log in memory; nothing is run and no network is reached
/** The rule for a read a sweep asks again by itself (HEY-448): no error until it has failed for ten minutes, and one line for an outage. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createCallLedger } from "../outside-calls/call-outcomes.ts";
import { duringBoardStop } from "../pool/board-stop.ts";
import { RepeatedReads } from "./repeated-reads.ts";
import type { Miss } from "./repeated-reads.types.ts";
import type { Seen } from "./repeated-reads-fixture.types.ts";

const MINUTE = 60_000;
const CI: Miss = { key: "ci A-1", service: "github", words: "A-1: CI could not be read", undone: "CI is not counted" };
const STATE: Miss = { key: "state A-2", service: "github", words: "A-2: its state could not be read", undone: "reviewers are kept" };

test("one read that fails while GitHub answers others is one info line, then one error of its own, and one line when it answers", () => {
  const board = world();
  every3Minutes(board, 8, () => board.alone(CI));
  board.up();
  board.reads.answered(CI.key);
  board.reads.answered(CI.key);
  assert.deepEqual(board.lines, [
    "A-1: CI could not be read level=info",
    "A-1: CI could not be read; it has failed for 12 minutes level=error",
    "answers again after 24 minutes: A-1: CI could not be read level=info",
  ]);
});

test("a read that joined an outage says its own error when GitHub answered other calls since it first failed", () => {
  const board = world();
  board.down(CI);
  board.advance(MINUTE);
  board.up();
  board.advance(MINUTE);
  every3Minutes(board, 4, () => board.down(CI));
  assert.deepEqual(board.lines.filter((line) => line.endsWith("level=error")), ["A-1: CI could not be read; it has failed for 11 minutes level=error"]);
});

test("an outage is one error that names each thing not done once, and one line at its end", () => {
  const board = world();
  every3Minutes(board, 6, () => board.down(CI, { ...CI, key: "ci A-3", words: "A-3: CI could not be read" }, STATE));
  board.up();
  board.reads.answered("something else");
  board.reads.answered(CI.key);
  assert.deepEqual(board.lines, [
    "A-1: CI could not be read level=info",
    "GitHub has not answered for 12 minutes, so meanwhile: CI is not counted; reviewers are kept level=error",
    "GitHub answers again, after 18 minutes level=info",
  ]);
});

test("an outage that ends before ten minutes writes no end line, and each read keeps the time it first failed", () => {
  const board = world();
  board.down(CI);
  board.advance(MINUTE);
  board.up();
  board.advance(3 * MINUTE);
  every3Minutes(board, 3, () => board.alone(CI));
  assert.deepEqual(board.lines, ["A-1: CI could not be read level=info", "A-1: CI could not be read; it has failed for 10 minutes level=error"]);
});

test("a read not asked for longer than three of its cadences starts afresh", () => {
  const board = world();
  board.alone(CI);
  board.advance(9 * MINUTE + 1);
  board.alone(CI);
  const slow = { ...STATE, everyMs: 10 * MINUTE };
  board.alone(slow);
  board.advance(11 * MINUTE);
  board.alone(slow);
  assert.deepEqual(board.lines.map((line) => line.slice(line.lastIndexOf(" ") + 1)), ["level=info", "level=info", "level=info", "level=error"]);
});

test("a read that names no service is never part of an outage", () => {
  const board = world();
  const late: Miss = { key: "plugin-checks github", words: "plugin github fails", undone: "its checks are not run" };
  every3Minutes(board, 5, () => board.down(late));
  assert.deepEqual(board.lines, ["plugin github fails level=info", "plugin github fails; it has failed for 12 minutes level=error"]);
});

test("a miss while the board stops is neither said nor counted", async () => {
  const board = world();
  await duringBoardStop(() => Promise.resolve(board.down(CI)));
  assert.deepEqual([board.lines, board.reads.hasFailedLong(CI.key)], [[], false]);
  board.advance(20 * MINUTE);
  board.down(CI);
  assert.deepEqual(board.lines, ["A-1: CI could not be read level=info"]);
});

/** Plays `seen` `times` times over `board`, three minutes apart. */
function every3Minutes(board: ReturnType<typeof world>, times: number, seen: Seen): void {
  for (let at = 0; at < times; at += 1) {
    seen();
    board.advance(3 * MINUTE);
  }
}

/** The rule over a clock the test moves and a ledger of calls: `down` fails a call and then the read, `up` answers a call. */
function world() {
  const clock = { at: 1_000_000 };
  const calls = createCallLedger(() => clock.at);
  const lines: string[] = [];
  const reads = new RepeatedReads({ now: () => clock.at, calls, log: (line) => void lines.push(line) });
  const advance = (ms: number): void => { clock.at += ms; };
  const down = (...misses: Miss[]): void => {
    for (const miss of misses) {
      calls.observe("github", true);
      reads.missed(miss);
    }
  };
  const alone = (miss: Miss): void => {
    calls.observe("github", false);
    reads.missed(miss);
  };
  const up = (): void => { calls.observe("github", false); };
  return { reads, lines, advance, down, alone, up };
}
