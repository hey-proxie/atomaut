// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the code host, the reviewer, herdr and the clock are all injected fakes; nothing is spawned
/**
 * HEY-5: a person starts or restarts a pull request's reviewer through the board, against the pool's own memory of its reviewers. Built on `pool-fixture.ts`: a pool over the in-memory code host and reviewer, with the finished run NBF-1
 * holding the pull request. Each ask goes through the board's pull request routes, as `agent-org mcp`'s `review` sends it.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createFakeCodeHost } from "../plugins/fakes/code-host.ts";
import { createFakeReviewer } from "../plugins/fakes/reviewer.ts";
import { testEach } from "../lib/test-each.ts";
import { boardLogOf } from "./board-log-capture.ts";
import { poolFixture } from "./pool-fixture.ts";
import type { PoolDeps } from "./pool.ts";
import { pullRoute } from "./pull-route.ts";
import type { Outcome } from "./queue/queue-entries-and-outcomes.ts";
import { loadReviewerGate, readReviewerMemory, REVIEWER_LOGIN, reviewerMemoryPath, writeReviewerMemory } from "./reviewer-port.ts";

const REPO = "a11ign/nbl-ui-netbox";
const HEAD = "h1";

type Said = Readonly<{ said?: string; error?: string }>;

/**
 * Moves the pull request on while its reviewer is retired.
 *
 * @param run the board
 * @param now what the pull request has become once the retire is over
 */
function moveDuringRetire(run: Awaited<ReturnType<typeof board>>, now: Readonly<{ head: string; settled: boolean }>): void {
  const retire = run.reviewer.retire.bind(run.reviewer);
  Object.assign(run.reviewer, {
    retire: async (url: string) => {
      Object.assign(run.pull, now);
      return retire(url);
    },
  });
}

/** A pool whose reviewer is a fake, with the finished run NBF-1 holding pull request 11, at {@link HEAD} and green; `deps` replaces parts of the pool's. */
async function board(deps: Partial<PoolDeps> = {}) {
  await loadReviewerGate();
  const fixture = poolFixture({ keys: ["NBF-1"], tickets: { reviewer: "atomic", drafts: false }, descriptions: { "NBF-1": "## Done-when\n\nThe list sorts by name.\n" } });
  const host = createFakeCodeHost("worker-bot");
  const { url } = host.seedPull(REPO, 11, { head: HEAD, body: "Closes NBF-1\n", settled: true, trust: "inside" });
  const reviewer = createFakeReviewer();
  await reviewer.load();
  const queue = fixture.store.get();
  const outcome = { kind: "ready-pr", prs: [{ repo: "nbl-ui-netbox", url }] } as Outcome;
  fixture.store.set({ ...queue, entries: [{ ...queue.entries[0], phase: "finished", finishedAt: 15, outcome }] });
  const restart = () => fixture.restart({ codeHost: host, reviewer, ...deps });
  const pool = restart();
  const file = reviewerMemoryPath(fixture.settings.stateDir);
  const memory = () => readReviewerMemory(file).memory;
  const routes = { source: {} as never, now: () => 100, codeHost: host, repositories: async () => [REPO] };
  const postTo = async (over: Parameters<typeof pullRoute>[0], body: Record<string, unknown>) => (await pullRoute(over, "POST", "/api/pulls/review", body, new URLSearchParams())) as [number, Said];
  const post = (body: Record<string, unknown>) => postTo({ ...routes, review: pool.review }, body);
  const ask = (more: Record<string, unknown> = {}) => post({ pull: url, confirm: true, ...more });
  return { fixture, host, reviewer, pool, url, pull: host.pullAt(url)!, memory, file, post, postWithoutReview: (body: Record<string, unknown>) => postTo(routes, body), ask, restartBoard: restart, ref: { pr: url, head: HEAD } };
}

test("HEY-5: a review starts the reviewer at the pull request's head, told what a sweep tells it, and records url@head", async () => {
  const run = await board();
  let answer: [number, Said] | undefined;
  const lines = await boardLogOf(async () => { answer = await run.ask(); });
  assert.deepEqual(answer, [200, { said: `started fake-reviewer-1 for ${run.url} at ${HEAD}; its verdict posts as a review on the pull request` }]);
  assert.deepEqual(run.reviewer.started, [run.ref]);
  assert.match(run.reviewer.briefs[0]?.doneWhen ?? "", /The list sorts by name/);
  assert.deepEqual([...run.memory().started], [`${run.url}@${HEAD}`]);
  assert.ok(lines.some((line) => line.includes(`operator: review ${run.url} at ${HEAD}: started fake-reviewer-1`)), lines.join(""));
});

test("HEY-5: a second review starts nothing, while the reviewer is there and after it has gone", async () => {
  const run = await board();
  await run.ask();
  assert.match((await run.ask())[1].said ?? "", /^a reviewer is already on .+ at h1; if it is stuck, restart: true retires it/);
  run.reviewer.wrote(run.ref, null);
  await run.reviewer.close(run.ref);
  assert.match((await run.ask())[1].said ?? "", /^a reviewer was already started for .+ at h1, so none is started again; if it is stuck, restart: true/);
  assert.equal(run.reviewer.started.length, 1);
});

test("HEY-5: a start another process recorded in the memory file is seen", async () => {
  const run = await board();
  const written = run.memory();
  written.started.add(`${run.url}@${HEAD}`);
  writeReviewerMemory(run.file, written);
  assert.match((await run.ask())[1].said ?? "", /already started/);
  assert.equal(run.reviewer.started.length, 0);
});

test("HEY-5: restart retires the reviewer, clears every url@ key from the memory and its file, and starts again", async () => {
  const run = await board();
  await run.ask();
  run.pull.head = "h2";
  let answer: [number, Said] | undefined;
  const lines = await boardLogOf(async () => { answer = await run.ask({ restart: true }); });
  assert.equal(answer?.[0], 200);
  assert.match(answer?.[1].said ?? "", /^restarted: started fake-reviewer-2 for .+ at h2;/);
  assert.deepEqual(run.reviewer.retired, [run.url]);
  assert.deepEqual(run.reviewer.started.at(-1), { pr: run.url, head: "h2" });
  assert.deepEqual([...run.memory().started], [`${run.url}@h2`], "the earlier head's key is gone from the file");
  assert.ok(lines.some((line) => line.includes(`operator: review ${run.url} at h2: restarted: retired the reviewer and started fake-reviewer-2`)), lines.join(""));
});

test("HEY-5: a pool that is restarted after a restart of the reviewer remembers the new start only", async () => {
  const run = await board();
  await run.ask();
  await run.ask({ restart: true });
  await run.restartBoard().reviewNewHeads();
  assert.equal(run.reviewer.started.length, 2, "the head is not started a third time");
});

test("HEY-5: a restart whose start is refused says the old reviewer is gone, and leaves the head for the next start", async () => {
  const run = await board();
  await run.ask();
  run.reviewer.refuseWith("the clone could not be fetched");
  const [status, { error }] = await run.ask({ restart: true });
  assert.equal(status, 409);
  assert.equal(error, `review ${run.url} at ${HEAD}: the old reviewer was retired, and no reviewer was started: the clone could not be fetched`);
  assert.deepEqual([...run.memory().started], [], "nothing is recorded for the pull request");
  run.reviewer.refuseWith(null);
  await run.pool.reviewNewHeads();
  assert.equal(run.reviewer.started.length, 2, "so the sweep starts it");
});

test("HEY-5: a reviewer that is still working is not retired: a 409, and nothing is cleared", async () => {
  const run = await board();
  await run.ask();
  Object.assign(run.reviewer, { retire: async () => ({ refusal: "no retire: reviewer-11 is still working, and is retired once it is not" }) });
  const [status, { error }] = await run.ask({ restart: true });
  assert.equal(status, 409);
  assert.equal(error, "not restarted, and nothing was forgotten: no retire: reviewer-11 is still working, and is retired once it is not");
  assert.deepEqual([...run.memory().started], [`${run.url}@${HEAD}`]);
  assert.equal(run.reviewer.started.length, 1);
});

/**
 * Holds the first read of a pull request's state: `reached` settles when it is asked for, and it answers once `release` is called. A sweep asks it between finding a head unstarted and recording the start.
 *
 * @param host the code host whose read is held
 */
function holdFirstStateRead(host: ReturnType<typeof createFakeCodeHost>) {
  const reached = signal();
  const held = signal();
  const read = host.readPullState.bind(host);
  let isFirst = true;
  Object.assign(host, {
    readPullState: async (url: string) => {
      const wasFirst = isFirst;
      isFirst = false;
      if (wasFirst) {
        reached.fire();
        await held.fired;
      }
      return read(url);
    },
  });
  return { reached: reached.fired, release: held.fire };
}

/** A promise, and what settles it. */
function signal() {
  let fire = () => {};
  const fired = new Promise<void>((done) => { fire = done; });
  return { fired, fire: () => fire() };
}

test("HEY-5: a review asked while a sweep is about to start the head waits for it, so one reviewer is started between them", async () => {
  const run = await board();
  const read = holdFirstStateRead(run.host);
  const sweep = run.pool.reviewNewHeads();
  await read.reached;
  const asked = run.ask();
  await new Promise((done) => setTimeout(done, 50));
  read.release();
  await Promise.all([sweep, asked]);
  assert.equal(run.reviewer.started.length, 1);
  assert.match((await asked)[1].said ?? "", /^a reviewer is already on /);
});

testEach("HEY-5: a head that has its review is left alone, with or without restart", [{ name: "start", restart: false }, { name: "restart", restart: true }], async ({ restart }) => {
  const run = await board();
  run.pull.reviews = [{ author: REVIEWER_LOGIN, state: "APPROVED", commit: HEAD, at: 50 }];
  const [status, { said }] = await run.ask({ restart });
  assert.deepEqual([status, said], [200, `already reviewed at ${HEAD}: approved, so nothing is started for ${run.url}`]);
  assert.deepEqual([run.reviewer.started, run.reviewer.retired], [[], []]);
});

test("HEY-5: a pull request that is not open, or cannot be read, has nothing started or retired", async () => {
  const run = await board();
  run.pull.state = "merged";
  assert.deepEqual(await run.ask({ restart: true }), [409, { error: `${run.url} is merged, so nothing reviews it` }]);
  const [status, { error }] = await run.ask({ pull: `https://github.com/${REPO}/pull/99`, restart: true });
  assert.equal(status, 503);
  assert.match(error ?? "", /pull\/99 could not be read from the code host/);
  assert.deepEqual([run.reviewer.started, run.reviewer.retired], [[], []]);
});

test("HEY-5: a board that starts no reviewer says so", async () => {
  const run = await board({ reviewer: undefined });
  const [status, { error }] = await run.ask();
  assert.equal(status, 409);
  assert.match(error ?? "", /^this board starts no reviewer/);
});

testEach("HEY-5: a request that may not be asked is refused before anything is read", [
  { name: "no confirm", body: { confirm: undefined }, status: 400, error: /needs confirm: true/ },
  { name: "restart that is not a flag", body: { restart: "yes" }, status: 400, error: /restart must be true or false/ },
  { name: "no pull request", body: { pull: "nothing" }, status: 400, error: /pull must be a pull request's address/ },
], async ({ body, status, error }) => {
  const run = await board();
  const answer = await run.ask(body);
  assert.equal(answer[0], status);
  assert.match(answer[1].error ?? "", error);
  assert.deepEqual(run.reviewer.started, []);
});

test("HEY-5: a board whose pool reviews nothing answers 501, and a repo#n names the board's repository", async () => {
  const run = await board();
  assert.deepEqual(await run.postWithoutReview({ pull: run.url, confirm: true }), [501, { error: "this board's pool starts no review by hand" }]);
  assert.equal((await run.post({ pull: "nbl-ui-netbox#11", confirm: true }))[0], 200);
  assert.deepEqual(run.reviewer.started, [run.ref]);
});

testEach("HEY-5: a head whose checks have not settled green has nothing started, and the early sweep still starts it once they have", [{ name: "start", restart: false }, { name: "restart", restart: true }], async ({ restart }) => {
  const run = await board();
  run.pull.settled = false;
  assert.deepEqual(await run.ask({ restart }), [409, { error: `${run.url} at ${HEAD}: its required checks have not settled green, so nothing is started or retired` }]);
  assert.deepEqual([run.reviewer.started, run.reviewer.retired], [[], []]);
  run.pull.settled = true;
  await run.pool.startGreenReviewers();
  assert.deepEqual(run.reviewer.started, [run.ref]);
});

test("HEY-5: a restart on a head whose checks are not green keeps the reviewer and what is remembered of it", async () => {
  const run = await board();
  await run.ask();
  run.pull.settled = false;
  assert.equal((await run.ask({ restart: true }))[0], 409);
  assert.deepEqual(run.reviewer.retired, []);
  assert.deepEqual([...run.memory().started], [`${run.url}@${HEAD}`]);
});

test("HEY-5: a restart starts on the head the pull request has once the retire is over", async () => {
  const run = await board();
  await run.ask();
  moveDuringRetire(run, { head: "h2", settled: true });
  assert.match((await run.ask({ restart: true }))[1].said ?? "", /^restarted: started fake-reviewer-2 for .+ at h2;/);
  assert.deepEqual(run.reviewer.started.at(-1), { pr: run.url, head: "h2" });
});

test("HEY-5: a head that stops being green during the retire is not started, and the answer says the old reviewer is gone", async () => {
  const run = await board();
  await run.ask();
  moveDuringRetire(run, { head: "h2", settled: false });
  assert.deepEqual(await run.ask({ restart: true }), [409, { error: `review ${run.url} at h2: the old reviewer was retired, and no reviewer was started: its required checks have not settled green` }]);
  assert.equal(run.reviewer.started.length, 1);
});
