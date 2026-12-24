// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- herdr, the code host, the reviewer and the clock are injected fakes; nothing is spawned
/**
 * HEY-287: a hint also reads the feedback of its repository, and of no other. The full watch and a repository's watch take turns, so neither is lost.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readsSettled, wokenPassFinished } from "../pool-settle/pool-settled-fixture.ts";
import { UNREAD_WATCHES } from "../pool/waiting/pool-unread-pulls.ts";
import { loadSignals } from "../board-signals/store.ts";
import { amendHolds } from "../merge-holds/store.ts";
import { asked, finishedRuns, OTHER, REPO, settledHint, T0 } from "./feedback-fixture.ts";

test("HEY-287: a review delivery starts a round from a read of its repository, and of no other", async () => {
  const board = await finishedRuns([{ repo: REPO }, { repo: OTHER }]);
  board.comment(1);
  board.comment(2);
  await settledHint(board, 1);
  assert.notEqual(board.entry(1).phase, "finished", "the hinted repository's run has its round");
  assert.equal(board.entry(2).phase, "finished");
  assert.equal(board.reads(2), 0, "and nothing of the other repository is read");
  assert.deepEqual([board.made(`refreshPull ${board.url(1)}`), board.made("refreshPull")], [2, 2], "the hint's, and the merged check before the round's hold, both of the hinted pull request");
  assert.equal(board.made(`readDefaultBranchRed ${OTHER}`), 0);
});

test("HEY-287: a check that also fails on another run's pull request starts no round in a repository's watch", async () => {
  const alone = await finishedRuns([{ repo: REPO, paths: ["src/a/"] }]);
  alone.fail(1);
  await settledHint(alone, 1);
  assert.notEqual(alone.entry(1).phase, "finished", "a red check of its own starts a round");
  const beside = await finishedRuns([{ repo: REPO, paths: ["src/a/"] }, { repo: REPO, paths: ["src/b/"] }]);
  beside.fail(1);
  beside.fail(2);
  await settledHint(beside, 1);
  assert.equal(beside.entry(1).phase, "finished");
});

test("HEY-287: a run with pull requests in two repositories has its checks compared in both, and only the hinted repository's runs are answered", async () => {
  const board = await finishedRuns([{ repo: REPO, paths: ["src/a/"], alsoIn: OTHER }, { repo: OTHER, paths: ["src/b/"] }]);
  board.fail(1, OTHER);
  board.fail(2);
  await settledHint(board, 1);
  assert.equal(board.entry(1).phase, "finished", "the other run fails it too, so it is not this run's");
  assert.equal(board.entry(2).pullHeads, undefined, "and the other run is compared, not answered");
});

test("HEY-287: a hint during a full watch is not lost", async () => {
  const board = await finishedRuns([{ repo: REPO }]);
  const held = board.holdNextRead();
  const full = board.pool.watchFeedback();
  await held.reached;
  board.comment(1);
  const hinted = board.pool.hintedReads().readPulls([board.url(1)]);
  held.release();
  await Promise.all([full, hinted]);
  await asked(board);
  assert.notEqual(board.entry(1).phase, "finished");
});

test("HEY-287: a full watch asked for during a repository's watch runs after it", async () => {
  const board = await finishedRuns([{ repo: REPO }, { repo: OTHER }]);
  const held = board.holdNextRead();
  const hinted = board.pool.hintedReads().readPulls([board.url(1)]);
  await held.reached;
  board.comment(2);
  const full = board.pool.watchFeedback();
  held.release();
  await Promise.all([full, hinted]);
  await asked(board);
  assert.notEqual(board.entry(2).phase, "finished");
});

test("HEY-287: a stacked run is left to the full watch, which restacks first", async () => {
  const board = await finishedRuns([{ repo: REPO, stackedOn: "other-branch" }]);
  board.comment(1);
  await settledHint(board, 1);
  assert.equal(board.entry(1).feedback, undefined, "a repository's watch does not answer it");
  await board.pool.watchFeedback();
  await asked(board);
  assert.match(board.entry(1).feedback ?? "", /New review feedback/);
});

test("HEY-287: a repository's watch reads the person's holds of that repository alone", async () => {
  const board = await finishedRuns([{ repo: REPO }]);
  const elsewhere = "https://github.com/a11ign/other-repo/pull/7";
  amendHolds(board.stateDir, () => ({ [elsewhere]: { key: "NBF-7", since: T0, refused: true, forPerson: true, person: { by: "a-person" } as never } }));
  const read: string[] = [];
  board.host.readPullRecord = async (url) => (read.push(url), null);
  await settledHint(board, 1);
  assert.deepEqual(read, [board.url(1)]);
  await board.pool.watchFeedback();
  assert.ok(read.includes(elsewhere), "which the full watch reads");
});

test("HEY-287: a requested change of the reviewer starts a round, with no look at the reviewer, whose attempts are counted by look", async () => {
  const board = await finishedRuns([{ repo: REPO }]);
  await settledHint(board, 1);
  const [ref] = board.reviewer.started;
  board.reviewer.wrote(ref, null);
  await settledHint(board, 1);
  assert.deepEqual(board.reviewer.reprompted, []);
  board.review(1, "CHANGES_REQUESTED");
  await settledHint(board, 1);
  assert.match(board.entry(1).feedback ?? "", /requested changes/);
});

test("HEY-287: hinted reads of an unreadable pull request do not count toward its signal", async () => {
  const board = await finishedRuns([{ repo: REPO }]);
  board.unreadable();
  for (let hint = 0; hint < UNREAD_WATCHES; hint += 1) await board.pool.hintedReads().readPulls([board.url(1)]);
  assert.deepEqual(loadSignals(board.stateDir).map(({ kind }) => kind), []);
  for (let watch = 0; watch < UNREAD_WATCHES; watch += 1) await board.pool.watchFeedback();
  assert.deepEqual(loadSignals(board.stateDir).map(({ kind }) => kind), ["unread-pull"]);
  await Promise.all([readsSettled(), wokenPassFinished()]);
});
