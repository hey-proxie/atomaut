import { test } from "node:test";
import assert from "node:assert/strict";
import { movedLine, throughMoves } from "./moved-paths.ts";
import type { MovedPath, ReplanMove } from "./moved-paths.types.ts";

const move = (over: Partial<MovedPath> = {}): MovedPath => ({ from: "repo:old/path", to: null, pull: 343, commit: "c", at: "2026-12-26T16:00:00Z", ...over });
const planning = (moved: readonly ReplanMove[]) => ({ plan: { model: "opus" as const, effort: "max" as const }, movedFor: moved });

test("HEY-444: a renamed path says its new name", () => {
  assert.equal(movedLine({ movedPaths: [move({ to: "repo:new/path" })] }), "`old/path` is now `new/path` (#343): overlaps are checked on the new name");
});

test("HEY-444: a gone path of a queued run says the plan is written again before the worker starts", () => {
  assert.equal(movedLine({ movedPaths: [move({ replan: "due" })] }), "`old/path` is gone (#343): it holds no ticket, and the plan is written again before the worker starts");
});

test("HEY-444: a run being planned again says which pull request moved the path", () => {
  const moved = { ...move(), added: [] };
  assert.equal(movedLine(planning([moved])), "planning again: #343 moved `old/path`");
});

test("HEY-444: a gone path of a run at work says it holds no other ticket", () => {
  assert.equal(movedLine({ movedPaths: [move()] }), "`old/path` is gone (#343): it holds no other ticket");
});

test("HEY-444: a plan the board cannot write again says so", () => {
  assert.equal(movedLine({ movedPaths: [move({ replan: "cannot" })] }), "`old/path` is gone (#343): it holds no ticket, and the board cannot write this plan again");
});

test("HEY-444: the line names the first moved path and counts the others, and there is none with nothing moved", () => {
  assert.equal(movedLine({ movedPaths: [move(), move({ from: "repo:b" })] }), "`old/path` and 1 more is gone (#343): it holds no other ticket");
  assert.equal(movedLine({}), null);
  assert.equal(movedLine({ movedPaths: [] }), null);
});

test("HEY-444: throughMoves renames, drops and keeps paths, each once", () => {
  const movedPaths = [move({ from: "r:a", to: "r:c" }), move({ from: "r:b" })];
  assert.deepEqual(throughMoves({ movedPaths }, ["r:a", "r:b", "r:c", "r:d"]), ["r:c", "r:d"]);
});
