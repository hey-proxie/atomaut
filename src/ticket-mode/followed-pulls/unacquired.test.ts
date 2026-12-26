// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the code host, the reviewer and the pool are the in-memory ones, and the state is a temporary directory; nothing is spawned and no network is reached
import { test } from "node:test";
import assert from "node:assert/strict";
import { ciRun, ENDED, gateJob, HEAD, macJob, MINUTE, redFeedback, RUN_ID } from "../unacquired-jobs/fixture.ts";
import { followBoard } from "./fixture.ts";

const lines = async (board: Awaited<ReturnType<typeof followed>>): Promise<string> => {
  const pulls = await board.list();
  return pulls.map(({ state }) => state).join(',');
};

/** A followed pull request, red behind a Mac job no runner took, at the time the job ended. */
async function followed() {
  const board = await followBoard({ settled: false, head: HEAD });
  board.clock.now = ENDED;
  board.pull.feedback = redFeedback(board.repo);
  const seed = (attempt: number): void => { board.host.ciRuns.runs.set(`${board.repo}#${RUN_ID}`, ciRun([macJob(board.repo), gateJob(board.repo)], { attempt })); };
  seed(1);
  await board.follow();
  return { ...board, seed };
}

test("HEY-394: follow_pr says the pull request waits for a Mac, with the try and its time, and lists nothing red", async () => {
  const board = await followed();
  await board.sweep();
  assert.match(await lines(board), /^waits for a Mac from GitHub, try 1 of 8, next at 04:05Z/);
  assert.deepEqual(board.items(), []);
});

test("HEY-394: after the eighth try a followed pull request is listed once, in its own item", async () => {
  const board = await followed();
  const tryAt = async (attempt: number): Promise<void> => {
    board.seed(attempt);
    board.clock.now += 61 * MINUTE;
    await board.sweep();
  };
  for (const attempt of [1, 2, 3, 4, 5, 6, 7, 8, 9]) await tryAt(attempt);
  board.restartPool();
  await board.sweep();
  assert.equal(board.host.checksAndClaims.reruns.length, 8);
  assert.deepEqual(board.items().map(({ kind, lane }) => [kind, lane]), [["followed-pull", "needs-you"]]);
  assert.match(board.items()[0].reason, /GitHub gave no Mac for demo \(macos\) in 8 tries/);
});
