// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the code host, the reviewer, herdr and the clock are all injected fakes; nothing is spawned
/**
 * HEY-5: a person starts or restarts a pull request's reviewer through the board, against the pool's own memory of its reviewers. Built on `pool-fixture.ts`: a pool over the in-memory code host and reviewer, with the finished run NBF-1
 * holding the pull request. Each ask goes through the board's pull request routes, as `atomaut mcp`'s `review` sends it.
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { test } from "node:test";
import { createFakeCodeHost } from "../plugins/fakes/code-host.ts";
import { createFakeReviewer } from "../plugins/fakes/reviewer.ts";
import { createFakeTracker, fakeTicket } from "../plugins/fakes/tracker.ts";
import { testEach } from "../lib/test-each.ts";
import { boardLogOf } from "./board-log-capture.ts";
import { poolFixture } from "./pool-fixture.ts";
import { APP_LOGIN, reviewerPostsAs } from "./pool-standoff-fixture.ts";
import type { PoolDeps } from "./pool.ts";
import { pullRoute } from "./pull-route.ts";
import type { Outcome } from "./queue/queue-entries-and-outcomes.ts";
import { ticketTextRead } from "./queue/queue-held-text.ts";
import { QUIET_MS } from "./reviewer-stall/decide.ts";
import { readReviewerMemory, REVIEWER_LOGIN, reviewedRepositoriesOf, reviewerMemoryPath, warmOrigins, writeReviewerMemory } from "./reviewer-port.ts";
import { sessionAnswersPath } from "./session-answers.ts";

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

/** A pool whose reviewer is a fake, with the finished run NBF-1 holding pull request 11, at {@link HEAD} and green; `deps` replaces parts of the pool's, and `login` is the account the reviewer posts as. */
async function board(deps: Partial<PoolDeps> = {}, login: string = REVIEWER_LOGIN) {
  await reviewerPostsAs(login);
  const fixture = poolFixture({ keys: ["NBF-1"], tickets: { reviewer: "atomic", drafts: false }, descriptions: { "NBF-1": "## Done-when\n\nThe list sorts by name.\n" } });
  const host = createFakeCodeHost("worker-bot");
  const { listed, repo } = await sweptBy(fixture.settings.clones);
  const { url } = host.seedPull(repo, 11, { head: HEAD, body: "Closes NBF-1\n", settled: true, trust: "inside" });
  const reviewer = createFakeReviewer();
  await reviewer.load();
  const queue = fixture.store.get();
  const outcome = { kind: "ready-pr", prs: [{ repo: "nbl-ui-netbox", url }] } as Outcome;
  fixture.store.set({ ...queue, entries: [{ ...queue.entries[0], phase: "finished", finishedAt: 15, outcome }] });
  const restart = () => fixture.restart({ codeHost: host, reviewer, ...deps });
  const pool = restart();
  const file = reviewerMemoryPath(fixture.settings.stateDir);
  const memory = () => readReviewerMemory(file).memory;
  const routes = { source: {} as never, now: () => 100, codeHost: host, repositories: async () => [repo] };
  const postTo = async (over: Parameters<typeof pullRoute>[0], body: Record<string, unknown>) => (await pullRoute(over, "POST", "/api/pulls/review", body, new URLSearchParams())) as [number, Said];
  const post = (body: Record<string, unknown>) => postTo({ ...routes, review: pool.review }, body);
  const ask = (more: Record<string, unknown> = {}) => post({ pull: url, confirm: true, ...more });
  return { fixture, host, reviewer, pool, url, repo, listed, pull: host.pullAt(url)!, memory, file, post, postWithoutReview: (body: Record<string, unknown>) => postTo(routes, body), ask, restartBoard: restart, ref: { pr: url, head: HEAD } };
}

/**
 * The repositories a sweep of a pool with `clones` lists, and the one among them that is the clone `nbl-ui-netbox`. Its owner is the declared project's, which differs by the run (HEY-147: a reviewer's run declared another, the sweep
 * never listed the hardcoded one, and a test waited three days for its read). Asked of the gate, so after {@link reviewerPostsAs} has loaded it.
 */
async function sweptBy(clones: Readonly<Record<string, string>>) {
  const listed = reviewedRepositoriesOf(clones, await warmOrigins(clones));
  const repo = listed.find((repository) => repository.endsWith("/nbl-ui-netbox"));
  assert.ok(repo, `the sweep lists no nbl-ui-netbox: ${listed.join(", ")}`);
  return { listed, repo };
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

test("HEY-260: restart: true works on a stalled reviewer, which is replaced on the fallback model, and is still refused on a healthy one", async () => {
  const clock = { now: 100 };
  const run = await board({ now: () => clock.now });
  await run.ask();
  const retire = run.reviewer.retire.bind(run.reviewer);
  Object.assign(run.reviewer, { retire: async (url: string, how?: { stalled?: true }) => (how?.stalled === true ? retire(url, how) : { refusal: "reviewer-11 is still working, and is retired once it is not" }) });
  run.reviewer.progressing(run.ref, { output: "a", error: null });
  await run.pool.recoverStalledReviewers();
  const [status, { error }] = await run.ask({ restart: true });
  assert.equal(status, 409);
  assert.match(error ?? "", /is still working/);
  clock.now += QUIET_MS;
  await run.pool.recoverStalledReviewers();
  assert.match((await run.ask({ restart: true }))[1].said ?? "", /^restarted: started fake-reviewer-2 /);
  assert.deepEqual(run.reviewer.startedHow.at(-1), { fallback: true });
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

/**
 * Waits for the `sweep` to reach the read held for it, and fails when the sweep ends without asking: nothing else would ever end that wait.
 *
 * @param reached settles when the read is asked for
 * @param sweep the sweep that should ask for it
 * @param listed the repositories the sweep lists, for the failure to name
 */
function reachedDuring(reached: Promise<void>, sweep: Promise<void>, listed: readonly string[]): Promise<void> {
  const missed = sweep.then(() => assert.fail(`the sweep ended without reading the pull request's state; it listed ${listed.join(", ")}`));
  return Promise.race([reached, missed]);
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
  await reachedDuring(read.reached, sweep, run.listed);
  const asked = run.ask();
  await new Promise((done) => setTimeout(done, 50));
  read.release();
  await Promise.all([sweep, asked]);
  assert.equal(run.reviewer.started.length, 1);
  assert.match((await asked)[1].said ?? "", /^a reviewer is already on /);
});

const SHA = "8a0b74f5aaaa";
const NAMED = "755772d0bbbb";
const RULED = "## Done-when\n\nThe list sorts by name.\n\n## Decisions (Ann, 2026-12-22)\n\n* **Decision:** Keep it.\n";
const NAMES = `**Review of #11 at \`${NAMED.slice(0, 8)}\`, by reviewer-1: not convinced**`;

/** A board whose block at {@link HEAD} was answered by editing the description, with the sweep's re-review of it live. */
async function rereviewingBoard(): Promise<Awaited<ReturnType<typeof blockedBoard>>> {
  const run = await blockedBoard({ later: "## Done-when\n\nThe list sorts by name.\n" });
  await run.pool.reviewNewHeads();
  run.fixture.store.set({ ...run.fixture.store.get(), entries: [{ ...run.fixture.store.get().entries[0], finishedAt: 60 }] });
  run.pull.body = "Closes NBF-1\n\nOutside-Region: a.ts -- the sort lives there\n";
  await run.pool.reviewNewHeads();
  assert.equal(run.reviewer.started.length, 2, "the edit started a re-review");
  return run;
}

/** A board whose reviewer was started at `briefed` and ended, then blocked `head` with `body` as the review; `later` is the ticket the tracker holds after the block. */
async function blockedBoard({ head = HEAD, briefed = head, body = "", later = RULED }: Readonly<{ head?: string; briefed?: string; body?: string; later?: string }> = {}) {
  const tracker = createFakeTracker([fakeTicket("NBF-1", { description: "## Done-when\n\nThe list sorts by name.\n" })]);
  const run = await board({ source: tracker });
  run.pull.head = briefed;
  await run.ask();
  run.reviewer.wrote({ pr: run.url, head: briefed }, null);
  await run.reviewer.close({ pr: run.url, head: briefed });
  run.pull.head = head;
  run.pull.reviews = [{ author: REVIEWER_LOGIN, state: "CHANGES_REQUESTED", commit: head, at: 50, body }];
  await tracker.updateTicketText!("NBF-1", { description: later });
  return Object.assign(run, { tracker });
}

/** The copy the run of `run` holds of its ticket, moved on as the sweep of a blocked pull request moves it. */
const copyMoved = (run: Awaited<ReturnType<typeof board>>) => run.fixture.store.set(ticketTextRead(run.fixture.store.get(), "NBF-1", { description: RULED }));

test("HEY-207: without restart, a block whose ticket's Decisions changed since says restart re-reads them; with it, the head is re-reviewed with them and no round is counted", async () => {
  const run = await blockedBoard();
  assert.deepEqual((await run.ask())[1], { said: `already reviewed at ${HEAD}: changes requested, so nothing is started for ${run.url}; the ticket's Decisions changed since: restart: true starts a re-review that reads them` });
  assert.equal(run.reviewer.started.length, 1);
  const [status, { said }] = await run.ask({ restart: true });
  assert.equal(status, 200);
  assert.match(said ?? "", /^restarted: re-review of the block: started /);
  assert.match(run.reviewer.briefs.at(-1)?.decisions ?? "", /Keep it\./);
  assert.ok(run.reviewer.briefs.at(-1)?.rereview?.decisions?.some(({ text }) => text === "* **Decision:** Keep it."));
  assert.equal(run.fixture.store.get().entries[0].rounds ?? 0, 0);
});

test("HEY-207: a block whose ticket's Decisions are unchanged is left alone, restart or not", async () => {
  const run = await blockedBoard({ later: "## Done-when\n\nThe list sorts by name, and the head moves.\n" });
  const [, { said }] = await run.ask({ restart: true });
  assert.equal(said, `already reviewed at ${HEAD}: changes requested, so nothing is started for ${run.url}`);
  assert.deepEqual([run.reviewer.started.length, run.reviewer.retired], [1, []]);
});

test("HEY-207: a review whose body names another commit is compared with that commit's look, and the answer names it", async () => {
  const run = await blockedBoard({ head: SHA, briefed: NAMED, body: NAMES });
  const said = (await run.ask())[1].said ?? "";
  assert.ok(said.startsWith(`already reviewed at ${SHA.slice(0, 8)} (the review names ${NAMED.slice(0, 8)}): changes requested`), said);
  assert.match(said, /Decisions changed since: restart: true/);
  assert.match((await run.ask({ restart: true }))[1].said ?? "", /^restarted: re-review of the block: /);
});

test("HEY-207: the sweep re-reviews such a block without a person, once", async () => {
  const run = await blockedBoard({ head: SHA, briefed: NAMED, body: NAMES });
  copyMoved(run);
  await run.pool.reviewNewHeads();
  assert.equal(run.reviewer.started.length, 2);
  assert.match(run.reviewer.briefs.at(-1)?.decisions ?? "", /Keep it\./);
  run.reviewer.wrote({ pr: run.url, head: SHA }, null);
  await run.pool.reviewNewHeads();
  assert.equal(run.reviewer.started.length, 2, "not again for the same Decisions");
});

test("HEY-207: a block the board has no look for allows a person's restart when the ticket states Decisions, and the sweep does not re-review it", async () => {
  const run = await blockedBoard({ head: SHA, briefed: NAMED });
  copyMoved(run);
  await run.pool.reviewNewHeads();
  assert.equal(run.reviewer.started.length, 1);
  assert.match((await run.ask())[1].said ?? "", /the board cannot tell whether the ticket's Decisions changed since/);
  assert.match((await run.ask({ restart: true }))[1].said ?? "", /^restarted: re-review of the block: /);
});

test("HEY-207: an approved head is left alone though the ticket's Decisions changed", async () => {
  const run = await blockedBoard();
  run.pull.reviews = [{ author: REVIEWER_LOGIN, state: "APPROVED", commit: HEAD, at: 60 }];
  assert.equal((await run.ask({ restart: true }))[1].said, `already reviewed at ${HEAD}: approved, so nothing is started for ${run.url}`);
  assert.deepEqual(run.reviewer.retired, []);
});

testEach("HEY-5: a head that is approved or has changes requested is left alone, with or without restart", [
  { name: "approved, start", restart: false, state: "APPROVED", word: "approved" }, { name: "approved, restart", restart: true, state: "APPROVED", word: "approved" },
  { name: "changes requested, start", restart: false, state: "CHANGES_REQUESTED", word: "changes requested" }, { name: "changes requested, restart", restart: true, state: "CHANGES_REQUESTED", word: "changes requested" },
], async ({ restart, state, word }) => {
  const run = await board();
  run.pull.reviews = [{ author: REVIEWER_LOGIN, state, commit: HEAD, at: 50 }];
  const [status, { said }] = await run.ask({ restart });
  assert.deepEqual([status, said], [200, `already reviewed at ${HEAD}: ${word}, so nothing is started for ${run.url}`]);
  assert.deepEqual([run.reviewer.started, run.reviewer.retired], [[], []]);
});

test("HEY-5: a pull request that is not open, or cannot be read, has nothing started or retired", async () => {
  const run = await board();
  run.pull.state = "merged";
  assert.deepEqual(await run.ask({ restart: true }), [409, { error: `${run.url} is merged, so nothing reviews it` }]);
  const [status, { error }] = await run.ask({ pull: `https://github.com/${run.repo}/pull/99`, restart: true });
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

/** A rollup whose required `gate` is still running, as the code host's view carries it. */
const GATE_RUNNING = { statusCheckRollup: [{ name: "gate", status: "IN_PROGRESS" }, { name: "lint", status: "COMPLETED", conclusion: "SUCCESS" }] };

testEach("HEY-5: a head whose checks have not settled green has nothing started, and the early sweep still starts it once they have", [{ name: "start", restart: false }, { name: "restart", restart: true }], async ({ restart }) => {
  const run = await board();
  run.pull.settled = false;
  run.pull.view = GATE_RUNNING;
  assert.deepEqual(await run.ask({ restart }), [409, { error: `${run.url} at ${HEAD}: its required checks have not settled green (gate is running), so nothing is started or retired` }]);
  assert.deepEqual([run.reviewer.started, run.reviewer.retired], [[], []]);
  run.pull.settled = true;
  await run.pool.startGreenReviewers();
  assert.deepEqual(run.reviewer.started, [run.ref]);
});

test("HEY-329: the pull request record and the refused review give one reason for one state", async () => {
  const run = await board();
  run.pull.settled = false;
  run.pull.view = GATE_RUNNING;
  const routes = { source: {} as never, now: () => 100, codeHost: run.host, repositories: async () => [run.repo] };
  const [, record] = (await pullRoute(routes, "GET", "/api/pulls/record", {}, new URLSearchParams({ pull: run.url }))) as [number, { reviewGate?: string }];
  const [, { error }] = await run.ask();
  assert.equal(record.reviewGate, "not settled green (gate is running)");
  assert.ok(error?.includes("(gate is running)"), error);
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
  run.pull.view = GATE_RUNNING;
  assert.deepEqual(await run.ask({ restart: true }), [409, { error: `review ${run.url} at h2: the old reviewer was retired, and no reviewer was started: its required checks have not settled green (gate is running)` }]);
  assert.equal(run.reviewer.started.length, 1);
});

const ASKS = `**Review of #11 at \`${HEAD}\`, by reviewer-1: needs a decision (CI run 41)**\n\nReading 1: hold the plan. Reading 2: accept the departure.\n`;

/** A board whose pull request's only review, at {@link HEAD}, is the declared reviewer App's `needs a decision`, on a head whose first reviewer has gone. */
async function askedBoard(): Promise<Awaited<ReturnType<typeof board>>> {
  const run = await board({}, APP_LOGIN);
  await run.ask();
  run.reviewer.wrote(run.ref, null);
  await run.reviewer.close(run.ref);
  run.pull.reviews = [{ author: APP_LOGIN, state: "COMMENTED", commit: HEAD, at: 50, body: ASKS }];
  return run;
}

test("HEY-100: restart on a head whose only review is needs-a-decision retires the reviewer and starts a re-review of it", async () => {
  const run = await askedBoard();
  const [status, { said }] = await run.ask({ restart: true });
  assert.equal(status, 200);
  assert.match(said ?? "", /^restarted: re-review of the request for a decision: started fake-reviewer-2 for .+ at h1;/);
  assert.deepEqual(run.reviewer.retired, [run.url]);
  assert.deepEqual(run.reviewer.started.at(-1), run.ref);
  assert.equal(run.reviewer.briefs.at(-1)?.rereview?.askedDecision, true);
  assert.deepEqual([...run.memory().started], [`${run.url}@${HEAD}`], "the head's memory is kept");
});

test("HEY-100: without restart, a needs-a-decision head starts nothing and the answer names restart", async () => {
  const run = await askedBoard();
  const [status, { said }] = await run.ask();
  assert.deepEqual([status, said], [200, `already reviewed at ${HEAD}: needs a decision, so nothing is started for ${run.url}; restart: true starts a re-review that reads the ticket's Decisions`]);
  assert.deepEqual([run.reviewer.started.length, run.reviewer.retired], [1, []]);
});

test("HEY-100: a restart of a needs-a-decision head quotes the session's answers given since the verdict", async () => {
  const run = await askedBoard();
  const file = sessionAnswersPath(run.fixture.settings.stateDir);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({ answers: [{ key: "NBF-1", ask: "May it?", at: 0, result: "It may.", answeredAt: 60 }] }));
  await run.ask({ restart: true });
  assert.deepEqual(run.reviewer.briefs.at(-1)?.rereview?.replies, [{ author: "the person's session", url: "", text: "Asked: May it?\nAnswered: It may." }]);
});

test("HEY-100: a restart of a needs-a-decision head whose re-review is refused says the old reviewer is gone", async () => {
  const run = await askedBoard();
  run.reviewer.refuseWith("the clone could not be fetched");
  const [status, { error }] = await run.ask({ restart: true });
  assert.equal(status, 409);
  assert.equal(error, `review ${run.url} at ${HEAD}: the old reviewer was retired, and no reviewer was started: the clone could not be fetched`);
});

test("HEY-100: a head that moves while the needs-a-decision reviewer is retired gets a first review of the new head", async () => {
  const run = await askedBoard();
  moveDuringRetire(run, { head: "h2", settled: true });
  const [, { said }] = await run.ask({ restart: true });
  assert.match(said ?? "", /^restarted: started fake-reviewer-2 for .+ at h2;/);
  assert.equal(run.reviewer.briefs.at(-1)?.rereview, undefined);
});

testEach("HEY-325: a block being re-reviewed says so, with or without restart, and nothing is started or retired", [{ name: "start", restart: false }, { name: "restart", restart: true }], async ({ restart }) => {
  const run = await rereviewingBoard();
  assert.deepEqual(await run.ask({ restart }), [200, { said: `a re-review of ${run.url} at ${HEAD} is under way, so nothing is started` }]);
  assert.deepEqual([run.reviewer.started.length, run.reviewer.retired], [2, []]);
});

test("HEY-325: once the re-review has ended, the block reads as already reviewed again", async () => {
  const run = await rereviewingBoard();
  run.reviewer.wrote(run.ref, null);
  await run.reviewer.close(run.ref);
  assert.equal((await run.ask())[1].said, `already reviewed at ${HEAD}: changes requested, so nothing is started for ${run.url}`);
});

test("HEY-325: a block being re-reviewed whose Decisions changed since names restart, which would start another", async () => {
  const run = await rereviewingBoard();
  await run.tracker.updateTicketText!("NBF-1", { description: RULED });
  assert.equal((await run.ask())[1].said, `a re-review of ${run.url} at ${HEAD} is under way, so nothing is started; if it is stuck, restart: true retires it and starts another`);
});

test("HEY-325: a request for a decision being re-reviewed says so without restart", async () => {
  const run = await askedBoard();
  await run.ask({ restart: true });
  assert.deepEqual((await run.ask())[1], { said: `a re-review of ${run.url} at ${HEAD} is under way, so nothing is started; if it is stuck, restart: true retires it and starts another` });
  assert.equal(run.reviewer.started.length, 2);
});

test("HEY-325: a first reviewer still closing after its verdict is not called a re-review", async () => {
  const run = await board();
  await run.ask();
  run.pull.reviews = [{ author: REVIEWER_LOGIN, state: "CHANGES_REQUESTED", commit: HEAD, at: 50 }];
  assert.equal((await run.ask())[1].said, `already reviewed at ${HEAD}: changes requested, so nothing is started for ${run.url}`);
});
