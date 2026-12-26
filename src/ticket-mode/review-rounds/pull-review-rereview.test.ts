// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the code host, the reviewer, herdr and the clock are all injected fakes; nothing is spawned
/** module: HEY-325 -- what a person's review ask answers while a re-review of the head is under way */
import assert from "node:assert/strict";
import { test } from "node:test";
import { testEach } from "../../lib/test-each.ts";
import { askedBoard, blockedBoard, board, HEAD, RULED } from "../pull-routes/pull-review-route-fixture.ts";
import { REVIEWER_LOGIN } from "../reviewer-port/reviewer-port.ts";

testEach("HEY-325: a block being re-reviewed says so, with or without restart, and nothing is started or retired", [{ name: "start", restart: false }, { name: "restart", restart: true }], async ({ restart }) => {
  const run = await rereviewingBoard();
  assert.deepEqual(await run.ask({ restart }), [200, { said: `a re-review of ${run.url} at ${HEAD} is under way, so nothing is started` }]);
  assert.deepEqual([run.reviewer.started.length, run.reviewer.retired], [2, []]);
});

test("HEY-325: once the re-review has ended, the block reads as already reviewed again", async () => {
  const run = await rereviewingBoard();
  run.reviewer.wrote(run.ref, null);
  await run.reviewer.close(run.ref);
  const [, answer] = await run.ask();
  assert.equal(answer.said, `already reviewed at ${HEAD}: changes requested, so nothing is started for ${run.url}`);
});

test("HEY-325: a block being re-reviewed whose Decisions changed since names restart, which would start another", async () => {
  const run = await rereviewingBoard();
  await run.tracker.updateTicketText!("NBF-1", { description: RULED });
  const [, answer] = await run.ask();
  assert.equal(answer.said, `a re-review of ${run.url} at ${HEAD} is under way, so nothing is started; if it is stuck, restart: true retires it and starts another`);
});

test("HEY-325: a re-review that has posted its verdict is not under way, though its reviewer is still there", async () => {
  const run = await rereviewingBoard();
  run.pull.reviews = [{ author: REVIEWER_LOGIN, state: "CHANGES_REQUESTED", commit: HEAD, at: 200 }];
  const [, answer] = await run.ask();
  assert.equal(answer.said, `already reviewed at ${HEAD}: changes requested, so nothing is started for ${run.url}`);
});

test("HEY-325: no restart is advised while the head's checks would refuse one", async () => {
  const run = await askedBoard();
  await run.ask({ restart: true });
  run.pull.settled = false;
  const [, answer] = await run.ask();
  assert.equal(answer.said, `a re-review of ${run.url} at ${HEAD} is under way, so nothing is started`);
});

test("HEY-325: a request for a decision being re-reviewed says so without restart", async () => {
  const run = await askedBoard();
  await run.ask({ restart: true });
  const [, answer] = await run.ask();
  assert.deepEqual(answer, { said: `a re-review of ${run.url} at ${HEAD} is under way, so nothing is started; if it is stuck, restart: true retires it and starts another` });
  assert.equal(run.reviewer.started.length, 2);
});

test("HEY-325: a first reviewer still closing after its verdict is not called a re-review", async () => {
  const run = await board();
  await run.ask();
  run.pull.reviews = [{ author: REVIEWER_LOGIN, state: "CHANGES_REQUESTED", commit: HEAD, at: 50 }];
  const [, answer] = await run.ask();
  assert.equal(answer.said, `already reviewed at ${HEAD}: changes requested, so nothing is started for ${run.url}`);
});

/** A board whose block at {@link HEAD} was answered by editing the description, with the sweep's re-review of it live. */
async function rereviewingBoard(): Promise<Awaited<ReturnType<typeof blockedBoard>>> {
  const run = await blockedBoard({ later: "## Done-when\n\nThe list sorts by name.\n" });
  await run.pool.reviewNewHeads();
  const queue = run.fixture.store.get();
  run.fixture.store.set({ ...queue, entries: [{ ...queue.entries[0], finishedAt: 60 }] });
  run.pull.body = "Closes NBF-1\n\nOutside-Region: a.ts -- the sort lives there\n";
  await run.pool.reviewNewHeads();
  assert.equal(run.reviewer.started.length, 2, "the edit started a re-review");
  return run;
}
