// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the code host, the reviewer, herdr and the clock are all injected fakes; nothing is spawned
/**
 * HEY-5: a person starts or restarts a pull request's reviewer through the board, against the pool's own memory of its reviewers. Built on `pool-fixture.ts`: a pool over the in-memory code host and reviewer, with the finished run NBF-1
 * holding the pull request. Each ask goes through the board's pull request routes, as `atomaut mcp`'s `review` sends it.
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { test } from "node:test";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { testEach } from "../../lib/test-each.ts";
import { boardLogOf } from "../board-log/board-log-capture.ts";
import { askedBoard, blockedBoard, board, copyMoved, HEAD, NAMED, NAMES, SHA } from "./pull-review-route-fixture.ts";
import type { Said } from "./pull-review-route-fixture.types.ts";
import type { MovedPull, RetireHow, ReviewGateField } from "./pull-review-route.types.ts";
import { pullRoute } from "./pull-route.ts";
import { QUIET_MS } from "../reviewer-stall/decide.ts";
import { REVIEWER_LOGIN, writeReviewerMemory } from "../reviewer-port/reviewer-port.ts";
import { sessionAnswersPath } from "../session-asks/session-answers.ts";

/**
 * Moves the pull request on while its reviewer is retired.
 *
 * @param run the board
 * @param now what the pull request has become once the retire is over
 */
function moveDuringRetire(run: Awaited<ReturnType<typeof board>>, now: MovedPull): void {
  const retire = run.reviewer.retire.bind(run.reviewer);
  Object.assign(run.reviewer, {
    retire: async (url: string) => {
      Object.assign(run.pull, now);
      return retire(url);
    },
  });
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
  const [, { said: stuck = "" }] = await run.ask();
  assert.match(stuck, /^a reviewer is already on .+ at h1; if it is stuck, restart: true retires it/);
  run.reviewer.wrote(run.ref, null);
  await run.reviewer.close(run.ref);
  const [, { said: startedAgain = "" }] = await run.ask();
  assert.match(startedAgain, /^a reviewer was already started for .+ at h1, so none is started again; if it is stuck, restart: true/);
  assert.equal(run.reviewer.started.length, 1);
});

test("HEY-5: a start another process recorded in the memory file is seen", async () => {
  const run = await board();
  const written = run.memory();
  written.started.add(`${run.url}@${HEAD}`);
  writeReviewerMemory(run.file, written);
  const [, { said: answerSaid = "" }] = await run.ask();
  assert.match(answerSaid, /already started/);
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
  Object.assign(run.reviewer, { retire: async (url: string, how?: RetireHow) => (how?.stalled === true ? retire(url, how) : { refusal: "reviewer-11 is still working, and is retired once it is not" }) });
  run.reviewer.progressing(run.ref, { output: "a", error: null });
  await run.pool.recoverStalledReviewers();
  const [status, { error = "" }] = await run.ask({ restart: true });
  assert.equal(status, 409);
  assert.match(error, /is still working/);
  clock.now += QUIET_MS;
  await run.pool.recoverStalledReviewers();
  const [, { said: restarted = "" }] = await run.ask({ restart: true });
  assert.match(restarted, /^restarted: started fake-reviewer-2 /);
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
  const missed = (async () => {
    await sweep;
    assert.fail(`the sweep ended without reading the pull request's state; it listed ${listed.join(", ")}`);
  })();
  return Promise.race([reached, missed]);
}

/** A promise, and what settles it. */
function signal() {
  const { promise: fired, resolve } = Promise.withResolvers<void>();
  return { fired, fire: () => resolve() };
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
  const [, askedAnswer] = await asked;
  assert.match(askedAnswer.said ?? "", /^a reviewer is already on /);
});

test("HEY-207: without restart, a block whose ticket's Decisions changed since says restart re-reads them; with it, the head is re-reviewed with them and no round is counted", async () => {
  const run = await blockedBoard();
  const [, firstAnswer] = await run.ask();
  assert.deepEqual(firstAnswer, { said: `already reviewed at ${HEAD}: changes requested, so nothing is started for ${run.url}; the ticket's Decisions changed since: restart: true starts a re-review that reads them` });
  assert.equal(run.reviewer.started.length, 1);
  const [status, { said = "" }] = await run.ask({ restart: true });
  assert.equal(status, 200);
  assert.match(said, /^restarted: re-review of the block: started /);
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
  const [, answered] = await run.ask();
  const said = answered.said ?? "";
  assert.ok(said.startsWith(`already reviewed at ${SHA.slice(0, 8)} (the review names ${NAMED.slice(0, 8)}): changes requested`), said);
  assert.match(said, /Decisions changed since: restart: true/);
  const [, restartAnswer] = await run.ask({ restart: true });
  assert.match(restartAnswer.said ?? "", /^restarted: re-review of the block: /);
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
  const [, blindAnswer] = await run.ask();
  assert.match(blindAnswer.said ?? "", /the board cannot tell whether the ticket's Decisions changed since/);
  const [, restartAnswer] = await run.ask({ restart: true });
  assert.match(restartAnswer.said ?? "", /^restarted: re-review of the block: /);
});

test("HEY-207: an approved head is left alone though the ticket's Decisions changed", async () => {
  const run = await blockedBoard();
  run.pull.reviews = [{ author: REVIEWER_LOGIN, state: "APPROVED", commit: HEAD, at: 60 }];
  const [, approvedAnswer] = await run.ask({ restart: true });
  assert.equal(approvedAnswer.said, `already reviewed at ${HEAD}: approved, so nothing is started for ${run.url}`);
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
  const [status, { error = "" }] = await run.ask({ pull: `https://github.com/${run.repo}/pull/99`, restart: true });
  assert.equal(status, 503);
  assert.match(error, /pull\/99 could not be read from the code host/);
  assert.deepEqual([run.reviewer.started, run.reviewer.retired], [[], []]);
});

test("HEY-5: a board that starts no reviewer says so", async () => {
  const run = await board({ reviewer: undefined });
  const [status, { error = "" }] = await run.ask();
  assert.equal(status, 409);
  assert.match(error, /^this board starts no reviewer/);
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
  const [postStatus] = await run.post({ pull: "nbl-ui-netbox#11", confirm: true });
  assert.equal(postStatus, 200);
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
  const [, record] = (await pullRoute(routes, "GET", { path: "/api/pulls/record", body: {}, query: new URLSearchParams({ pull: run.url }) })) as [number, ReviewGateField];
  const [, { error }] = await run.ask();
  assert.equal(record.reviewGate, "not settled green (gate is running)");
  assert.ok(error?.includes("(gate is running)"), error);
});

test("HEY-5: a restart on a head whose checks are not green keeps the reviewer and what is remembered of it", async () => {
  const run = await board();
  await run.ask();
  run.pull.settled = false;
  const [restartStatus] = await run.ask({ restart: true });
  assert.equal(restartStatus, 409);
  assert.deepEqual(run.reviewer.retired, []);
  assert.deepEqual([...run.memory().started], [`${run.url}@${HEAD}`]);
});

test("HEY-5: a restart starts on the head the pull request has once the retire is over", async () => {
  const run = await board();
  await run.ask();
  moveDuringRetire(run, { head: "h2", settled: true });
  const [, movedAnswer] = await run.ask({ restart: true });
  assert.match(movedAnswer.said ?? "", /^restarted: started fake-reviewer-2 for .+ at h2;/);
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

test("HEY-100: restart on a head whose only review is needs-a-decision retires the reviewer and starts a re-review of it", async () => {
  const run = await askedBoard();
  const [status, { said = "" }] = await run.ask({ restart: true });
  assert.equal(status, 200);
  assert.match(said, /^restarted: re-review of the request for a decision: started fake-reviewer-2 for .+ at h1;/);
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
  const [, { said = "" }] = await run.ask({ restart: true });
  assert.match(said, /^restarted: started fake-reviewer-2 for .+ at h2;/);
  assert.equal(run.reviewer.briefs.at(-1)?.rereview, undefined);
});
