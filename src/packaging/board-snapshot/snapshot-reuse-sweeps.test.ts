// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the fake code host's rows answer the board from a world held in memory (A11-160, step 8); the few cases that hand the snapshot a malformed answer do it through a `run` that returns a string, and nothing here calls or spawns gh (#1352, route (a))
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { forgetProcessSnapshot, SNAPSHOT_MAX_AGE_MS, withBoardSnapshot } from "../../board/board-snapshot.ts";
import { forgetActivation } from "../../plugins/active.ts";
import { board, boardOfPages, quiet, sweepOnce } from "./board-snapshot-fixture.ts";

afterEach(() => forgetActivation());

/**
 * A board of `pages` pages on the fake code host, and a count of the pages of it the snapshot has read.
 * The page count grows with the board, so a sweep per mutation made every added row raise the cost of every claim.
 * @param pages the number of pages the board holds
 */
function boardOf(pages: number) {
  const fake = board();
  boardOfPages(fake.world, pages);
  return { ...fake, boardPages: () => fake.asked("boardItemsPageOf").length };
}

test("#852: N board mutations in one process cost ONE sweep, not N", () => {
  forgetProcessSnapshot();
  const fake = boardOf(3);
  let mutations = 0;
  const MUTATION_COUNT = 20;
  for (let i = 0; i < MUTATION_COUNT; i += 1) {
    withBoardSnapshot(() => { mutations += 1; }, { ...quiet });
  }
  assert.equal(mutations, MUTATION_COUNT, "every mutation must still run -- this is a cost fix, not a skip");
  assert.equal(fake.boardPages(), 3,
    `${MUTATION_COUNT} mutations must cost one 3-page sweep. Before #852 this was ${MUTATION_COUNT * 3} pages, and the page count `
    + "grows with the board, so the old cost rose every time a row was filed");
});

test("#852 POSITIVE CONTROL: a fresh process still sweeps, so the reuse is not a skip", () => {
  const fake = boardOf(3);
  sweepOnce(quiet);
  assert.equal(fake.boardPages(), 3, "the FIRST mutation of a process must pay for a real sweep");
});

test("#852: the reuse EXPIRES, so the record is never more than the bound older than the change", () => {
  forgetProcessSnapshot();
  const fake = boardOf(1);
  const start = new Date("2026-09-13T12:00:00.000Z");
  const at = (ms: number) => new Date(start.getTime() + ms);
  withBoardSnapshot(() => {}, { ...quiet, now: () => start });
  withBoardSnapshot(() => {}, { ...quiet, now: () => at(SNAPSHOT_MAX_AGE_MS - 1000) });
  assert.equal(fake.boardPages(), 1, "inside the bound, the existing snapshot still describes the board");
  withBoardSnapshot(() => {}, { ...quiet, now: () => at(SNAPSHOT_MAX_AGE_MS + 1000) });
  assert.equal(fake.boardPages(), 2,
    "past the bound a fresh sweep is taken -- the trade is a snapshot slightly older than the mutation "
    + "it covers, and the bound is what keeps that sayable rather than unbounded");
});

test("#852: the snapshot FILE says it describes the board before the FIRST mutation", () => {
  forgetProcessSnapshot();
  boardOf(1);
  const written: string[] = [];
  withBoardSnapshot(() => {}, { ...quiet, writeFile: (_p, data) => { written.push(data); } });
  const parsed = JSON.parse(written[0]);
  assert.match(parsed.takenBefore, /first board mutation of this process/);
  assert.match(parsed.takenBefore, /reuse this snapshot/,
    "and it must say WHY it is not per-mutation, not merely that it is not");
});

test("#852: a REUSED snapshot is re-read from disk, so a deleted one does not license a mutation", () => {
  forgetProcessSnapshot();
  const fake = boardOf(1);
  const onDisk = new Set<string>();
  const dependencies = { ...quiet,
    writeFile: (p: string) => onDisk.add(p),
    exists: (p: string) => onDisk.has(p) };

  withBoardSnapshot(() => {}, dependencies);
  assert.equal(fake.boardPages(), 1, "the first mutation sweeps");
  withBoardSnapshot(() => {}, dependencies);
  assert.equal(fake.boardPages(), 1, "the second reuses it, because it is still there");

  onDisk.clear();
  let isRanWithNothingBehindIt = false;
  withBoardSnapshot(() => { isRanWithNothingBehindIt = true; }, dependencies);
  assert.equal(fake.boardPages(), 2,
    "the snapshot is gone, so the next mutation takes a FRESH sweep rather than trusting a remembered path");
  assert.equal(isRanWithNothingBehindIt, true, "and it still runs -- with a real snapshot behind it again");
});

test("#852: #399's guarantee is untouched -- a failed write still means the mutation never runs", () => {
  forgetProcessSnapshot();
  boardOf(1);
  let isRan = false;
  assert.throws(() => withBoardSnapshot(() => { isRan = true; },
    { ...quiet, writeFile: () => { throw new Error("read-only filesystem"); } }),
  /refusing to proceed/);
  assert.equal(isRan, false, "mutate must never be reached when the snapshot could not be written");
});
