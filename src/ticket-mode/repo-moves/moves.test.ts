// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- pure functions of the queue's record of moves; nothing is spawned and nothing reaches GitHub
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import { currentSlug, forgetMove, isMoved, movedPull, recordMove, isSamePullMoved } from "./moves.ts";

const OLD = "https://github.com/a11ign/agent-org/pull/7";
const NEW = "https://github.com/hey-proxie/atomaut/pull/7";
const EMPTY: Queue = { entries: [], max: 1, paused: false };

test("HEY-152: movedPull follows a move to the repository's current name, and a chain a → b → c to its end", () => {
  assert.equal(movedPull({ "a11ign/agent-org": "hey-proxie/atomaut" }, OLD), NEW);
  const chain = { "o/a": "o/b", "o/b": "o/c" };
  assert.equal(movedPull(chain, "https://github.com/o/a/pull/3"), "https://github.com/o/c/pull/3");
  assert.equal(currentSlug(chain, "O/A"), "o/c", "in any case");
});

test("HEY-152: movedPull stops on a cycle instead of looping, and leaves an address of no moved repository, and one that is no pull request, as it found it", () => {
  const cycle = { "o/a": "o/b", "o/b": "o/c", "o/c": "o/a" };
  assert.equal(movedPull(cycle, "https://github.com/o/a/pull/3"), "https://github.com/o/a/pull/3", "back where it began, and it answers");
  assert.equal(movedPull({ "o/a": "o/b" }, "https://github.com/Other/Repo/pull/3/files"), "https://github.com/other/repo/pull/3", "its canonical form");
  assert.equal(movedPull({ "o/a": "o/b" }, "https://linear.app/x/issue/HEY-1"), "https://linear.app/x/issue/HEY-1");
  assert.equal(isMoved({ "o/a": "o/b" }, "https://github.com/o/a/pull/3"), true);
  assert.equal(isMoved({ "o/a": "o/b" }, "https://github.com/o/z/pull/3"), false);
});

test("HEY-152: samePullMoved finds a pull request under both names when the move is recorded, another number or repository under neither, and isSamePull's own answers always hold", () => {
  const moves = { "a11ign/agent-org": "hey-proxie/atomaut" };
  assert.equal(isSamePullMoved(moves, OLD, NEW), true);
  assert.equal(isSamePullMoved(moves, NEW, `${OLD}/files`), true);
  assert.equal(isSamePullMoved(undefined, OLD, NEW), false, "the cause: with no move they are two pull requests");
  assert.equal(isSamePullMoved(moves, OLD, "https://github.com/hey-proxie/atomaut/pull/8"), false);
  assert.equal(isSamePullMoved(moves, OLD, "https://github.com/hey-proxie/other/pull/7"), false);
  assert.equal(isSamePullMoved(undefined, NEW, "https://github.com/Hey-Proxie/Atomaut/pull/7"), true);
});

test("HEY-152: recordMove lower-cases the old name, ignores a same-name answer ignoring case, and returns the same queue when it records nothing", () => {
  const recorded = recordMove(EMPTY, "A11ign/Agent-Org", "hey-proxie/atomaut");
  assert.deepEqual(recorded.repoMoves, { "a11ign/agent-org": "hey-proxie/atomaut" });
  assert.equal(recordMove(recorded, "a11ign/agent-org", "hey-proxie/atomaut"), recorded, "a move already on record");
  assert.equal(recordMove(EMPTY, "a11ign/agent-org", "A11IGN/Agent-Org"), EMPTY, "a name that equals its target, ignoring case");
});

test("HEY-152: recording x → y drops a standing y → x, and a longer way back, so a move back never makes a cycle", () => {
  const there = recordMove(EMPTY, "o/x", "o/y");
  assert.deepEqual(recordMove(there, "o/y", "o/x").repoMoves, { "o/y": "o/x" });
  const chain = recordMove(recordMove(EMPTY, "o/a", "o/b"), "o/b", "o/c");
  const back = recordMove(chain, "o/c", "o/a").repoMoves;
  assert.deepEqual(back, { "o/a": "o/b", "o/c": "o/a" }, "the link that would close the cycle (b → c) goes");
  assert.equal(currentSlug(back, "o/c"), "o/b", "and every name still has an end to follow to");
});

test("HEY-152: forgetMove drops the move of a name that is a repository of its own again, leaves no empty record, and is the same queue when none was recorded", () => {
  const two = recordMove(recordMove(EMPTY, "o/a", "o/b"), "o/c", "o/d");
  assert.deepEqual(forgetMove(two, "O/A").repoMoves, { "o/c": "o/d" });
  const once = recordMove(EMPTY, "o/a", "o/b");
  assert.equal(forgetMove(forgetMove(once, "o/a"), "o/a").repoMoves, undefined);
  assert.equal(forgetMove(two, "o/z"), two);
});
