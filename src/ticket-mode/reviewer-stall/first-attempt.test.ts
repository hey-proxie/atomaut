/** HEY-443 and HEY-550: a reviewer whose turn ended with no verdict posted is replaced, or its file reposted, within a minute, for a first review as for a re-review. */
import assert from "node:assert/strict";
import { utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { ReviewerProgress } from "../../plugins/contracts/reviewer.types.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeReviewer } from "../../plugins/fakes/reviewer.ts";
import { poolFixture } from "../pool/pool-fixture.ts";
import { reviewerPostsAs } from "../pool/standoff/pool-standoff-fixture.ts";
import type { Outcome } from "../queue/queue-entries-and-outcomes.ts";
import type { Repost } from "../reviewer-port/reviewer-memory-file.types.ts";
import { readReviewerMemory, REVIEWER_LOGIN, reviewerMemoryPath, writeReviewerMemory } from "../reviewer-port/reviewer-port.ts";
import { realOriginRun, reviewedRepositoriesOf, warmOrigins } from "../reviewer-port/reviewer-port/clone-repositories.ts";
import type { ScopeSeams } from "../run-scope/scope.types.ts";
import { fakeHost } from "../run-scope/scope-fixture.ts";
import { STALL_LOOK_MS } from "../server/feedback-sweeps.ts";
import type { BoardSetup, EndedTurn, LeftScope, Pane, Rereviewed } from "./first-attempt.types.ts";

const HEAD = "a1".repeat(20);
const START = Date.parse("2026-12-22T10:00:00Z");
const LIMIT_MS = 60_000;
const IDLE = { idle: true } as const;
/** The looks the board makes before the turn ends: five minutes of a working reviewer. */
const WORKING_LOOKS = 10;
/** Where in a look's period the turn ends. */
const OFFSETS_MS = [1, 1000, STALL_LOOK_MS / 2, STALL_LOOK_MS - 1, STALL_LOOK_MS];

/** One ended turn of a `kind` of review, ending `offset` ms into a look's period: one attempt, in time, a repost with a `file` and a fresh reviewer without, and no prompt. */
async function endedTurnIsSeenTo({ kind, file, offset }: EndedTurn): Promise<void> {
  const run = await board({ kind });
  await run.work();
  const endedAt = run.lastLookAt() + offset;
  if (file) run.reviewer.wrote(run.ref, verdictWritten(endedAt - 1000));
  for (let each = 0; each < 6; each += 1) await run.look("done", IDLE);
  assert.equal(run.sent.length, 1, `offset ${offset}: one attempt`);
  assert.ok(run.sent[0] - endedAt <= LIMIT_MS, `offset ${offset}: ${run.sent[0] - endedAt} ms after the end`);
  assert.deepEqual([run.reviewer.reposted.length, run.restarted(), run.reviewer.reprompted.length], file ? [1, 0, 0] : [0, 1, 0]);
}

/** A board whose reviewer on pull request 11 is started for a `kind` of review, its clock the test's, and each fresh start and repost it is sent timed. A re-review may start with `repost` on the head's record; `runScopes` gives its host's scope seams. */
async function board({ kind = "first review", repost, runScopes }: BoardSetup = {}) {
  await reviewerPostsAs(REVIEWER_LOGIN);
  const clock = { now: START };
  const fixture = poolFixture({ keys: ["NBF-1"], now: () => clock.now, tickets: { reviewer: "atomic", drafts: false } });
  const repository = present(reviewedRepositoriesOf(fixture.settings.clones, await warmOrigins(fixture.settings.clones, realOriginRun)).find((each) => each.endsWith("/nbl-ui-netbox")), "the reviewed nbl-ui-netbox repository");
  const host = createFakeCodeHost("worker-bot");
  const { url } = host.seedPull(repository, 11, { head: HEAD, settled: true, trust: "inside" });
  const reviewer = createFakeReviewer();
  await reviewer.load();
  const queue = fixture.store.get();
  fixture.store.set({ ...queue, entries: [{ ...queue.entries[0], phase: "finished", finishedAt: 15, outcome: { kind: "ready-pr", prs: [{ repo: "nbl-ui-netbox", url }] } as Outcome }] });
  const ref = { pr: url, head: HEAD };
  const pull = present(host.pullAt(url), "the pull request at the url");
  if (kind === "re-review") underRereview({ pull, url, stateDirectory: fixture.settings.stateDir, repost });
  const pool = fixture.restart({ codeHost: host, reviewer, ...(runScopes !== undefined && { runScopes: runScopes(fixture.settings.herdrSession) }) });
  if (kind === "re-review") await reviewer.start(ref);
  else await pool.review(url, { restart: false });
  const sent: number[] = [];
  const reads: number[] = [];
  const { start, repostVerdict } = reviewer;
  const startedBefore = reviewer.started.length;
  const { readReviewState } = host;
  Object.assign(reviewer, {
    start: async (...given: Parameters<typeof start>) => { sent.push(clock.now); return start(...given); },
    repostVerdict: async (...given: Parameters<typeof repostVerdict>) => { sent.push(clock.now); return repostVerdict(...given); },
  });
  Object.assign(host, { readReviewState: async (...given: Parameters<typeof readReviewState>) => { reads.push(clock.now); return readReviewState(...given); } });
  let looks = 0;
  const workerStarts = () => {
    const held = fixture.store.get();
    fixture.store.set({ ...held, entries: [{ ...held.entries[0], phase: "running" }] });
  };
  const look = async (output: string, rest: Pane) => {
    clock.now = START + looks * STALL_LOOK_MS;
    looks += 1;
    reviewer.progressing(ref, { output, error: null, ...rest });
    await pool.recoverStalledReviewers();
  };
  const lookAtGonePane = async () => {
    reviewer.progressing(ref, null);
    await pool.recoverStalledReviewers();
  };
  const work = async () => { for (let each = 0; each < WORKING_LOOKS; each += 1) await look(`step ${each}`, {}); };
  const lastLookAt = () => START + (looks - 1) * STALL_LOOK_MS;
  const restarted = () => reviewer.started.length - startedBefore;
  return { workerStarts, reviewer, ref, url, host, clock, sent, reads, restarted, look, lookAtGonePane, work, lastLookAt };
}

/** Makes the head of `url` one with a block to answer on its `pull` and a re-review under way, as the pool keeps it under `stateDirectory`, with `repost` as its record when given. */
function underRereview({ pull, url, stateDirectory, repost }: Rereviewed): void {
  Object.assign(pull, { reviews: [{ author: REVIEWER_LOGIN, state: "CHANGES_REQUESTED", commit: HEAD, at: START - 60_000, body: "Review of #11: not-convinced" }] });
  const path = reviewerMemoryPath(stateDirectory);
  const memory = readReviewerMemory(path).memory;
  const key = `${url}@${HEAD}`;
  memory.started.add(key);
  memory.rereviewed.add(key);
  memory.looks.set(key, { at: START, body: "", rereview: { replies: [] } });
  if (repost !== undefined) memory.reposts.set(key, { ...repost, since: START });
  writeReviewerMemory(path, memory);
}

/** A verdict file written at `at`. */
function verdictWritten(at: number): string {
  const path = join(temporaryDirectory("first-attempt-"), "verdict.md");
  writeFileSync(path, `**Review of #11 at \`${HEAD.slice(0, 8)}\`, by reviewer-11: convinced.**\n`);
  utimesSync(path, at / 1000, at / 1000);
  return path;
}

const CASES = (["first review", "re-review"] as const).flatMap((kind) => [true, false].map((file) => ({ kind, file })));

for (const { kind, file } of CASES) {
  test(`a ${kind} ${file ? "with" : "without"} a verdict file is seen to within a minute of the end of its turn, wherever in a look's period it ends`, async () => {
    for (const offset of OFFSETS_MS) await assert.doesNotReject(endedTurnIsSeenTo({ kind, file, offset }));
  });
}

/** What one ended turn of a re-review sends when the head's record is `repost`, with a verdict `file` or without. */
async function sentWithRecord(repost: Repost, { file }: Pick<EndedTurn, "file">): Promise<number[]> {
  const run = await board({ kind: "re-review", repost });
  await run.work();
  if (file) run.reviewer.wrote(run.ref, verdictWritten(run.lastLookAt()));
  for (let each = 0; each < 5; each += 1) await run.look("done", IDLE);
  return [run.reviewer.reposted.length, run.restarted()];
}

test("a replacement reviewer is owed its own first attempt: a retry's is replaced, a fresh one's file is posted, and a scheduled retry is left alone", async () => {
  assert.deepEqual(await sentWithRecord({ attempts: 0 }, { file: false }), [0, 1]);
  assert.deepEqual(await sentWithRecord({ attempts: 1, fresh: true }, { file: true }), [1, 0]);
  assert.deepEqual(await sentWithRecord({ attempts: 1, fresh: true }, { file: false }), [0, 0]);
  assert.deepEqual(await sentWithRecord({ attempts: 0, retryAt: START }, { file: true }), [0, 0]);
});

test("nothing is sent while the output changes, while the pane is not idle, or before 25 s of quiet", async () => {
  const run = await board();
  await run.work();
  for (let each = 0; each < 10; each += 1) await run.look(`still ${each}`, IDLE);
  for (let each = 0; each < 10; each += 1) await run.look("a long test command", {});
  await run.look("done", IDLE);
  await run.look("done", IDLE);
  assert.deepEqual(run.sent, []);
  await run.look("done", IDLE);
  assert.equal(run.sent.length, 1);
});

test("a verdict file still being written is waited for", async () => {
  const run = await board();
  await run.work();
  for (let each = 0; each < 8; each += 1) {
    run.reviewer.wrote(run.ref, verdictWritten(run.lastLookAt() + STALL_LOOK_MS));
    await run.look("done", IDLE);
  }
  assert.deepEqual(run.sent, []);
});

test("a reviewer just started that reads idle is given 30 s before its quiet counts", async () => {
  const run = await board();
  for (const each of [0, 1, 2, 3]) {
    await run.look("composer", IDLE);
    assert.deepEqual(run.sent, [], `look ${each}: ${each * STALL_LOOK_MS} ms after the start`);
  }
  await run.look("composer", IDLE);
  assert.equal(run.sent.length, 1);
});

test("one ended turn makes one attempt and one fresh read of GitHub, and a head with a record is left to the feedback sweep", async () => {
  const run = await board();
  await run.work();
  for (let each = 0; each < 3; each += 1) await run.look("done", IDLE);
  assert.equal(run.sent.length, 1);
  const readsAfterAttempt = run.reads.length;
  for (let each = 0; each < 10; each += 1) await run.look("done", IDLE);
  assert.deepEqual([run.sent.length, run.reads.length], [1, readsAfterAttempt]);
  for (let each = 0; each < 6; each += 1) await run.look("the fresh reviewer ended too", IDLE);
  assert.equal(run.sent.length, 1, "a fresh reviewer that ends with no file is not replaced at once");
});

test("a review already posted is owed nothing, and a pane that is gone is seen to at the first look", async () => {
  const posted = await board();
  await posted.work();
  const host = present(posted.host.pullAt(posted.url), "the pull request at the posted url");
  host.reviews = [{ author: REVIEWER_LOGIN, state: "APPROVED", commit: HEAD, at: posted.clock.now }];
  for (let each = 0; each < 6; each += 1) await posted.look("done", IDLE);
  assert.deepEqual(posted.sent, []);
  const gone = await board();
  gone.reviewer.wrote(gone.ref, null);
  await gone.lookAtGonePane();
  assert.equal(gone.sent.length, 1);
});

/** How many reviewers are started when the re-read of the pane right before the fresh start shows `last`, after two looks that read it ended. */
async function startedAfterLastRead(last: ReviewerProgress | null): Promise<number> {
  const run = await board();
  await run.work();
  await run.look("done", IDLE);
  await run.look("done", IDLE);
  const progress = run.reviewer.progress;
  let reads = 0;
  Object.assign(run.reviewer, { progress: async (ref: typeof run.ref) => { reads += 1; return reads > 1 ? last : progress(ref); } });
  await run.look("done", IDLE);
  assert.equal(reads, 2, "the pane is read again right before the start");
  return run.restarted();
}

test("HEY-550: no fresh reviewer is started when the last read finds the reviewer working again, saying something new, stopped on an error or unreadable", async () => {
  assert.equal(await startedAfterLastRead({ output: "done", error: null, idle: true }), 1);
  assert.equal(await startedAfterLastRead({ output: "done", error: null }), 0);
  assert.equal(await startedAfterLastRead({ output: "more", error: null, idle: true }), 0);
  assert.equal(await startedAfterLastRead({ output: "done", error: "at capacity", idle: true }), 0);
  assert.equal(await startedAfterLastRead({ unread: "the pane could not be read" }), 0);
});

test("HEY-550: a quiet re-reviewer whose run's worker is working is neither replaced nor closed by the first attempt", async () => {
  const run = await board({ kind: "re-review" });
  await run.work();
  run.workerStarts();
  run.reviewer.wrote(run.ref, null);
  for (let each = 0; each < 4; each += 1) await run.look("done", IDLE);
  assert.deepEqual([run.restarted(), run.reviewer.closed], [0, []]);
});

test("HEY-550: a re-reviewer heard again at the last read is left alone, not closed", async () => {
  const run = await board({ kind: "re-review" });
  await run.work();
  await run.look("done", IDLE);
  await run.look("done", IDLE);
  const progress = run.reviewer.progress;
  let reads = 0;
  Object.assign(run.reviewer, { progress: async (ref: typeof run.ref) => { reads += 1; return reads > 1 ? { output: "done", error: null } : progress(ref); } });
  run.reviewer.wrote(run.ref, null);
  await run.look("done", IDLE);
  assert.deepEqual([run.restarted(), run.reviewer.closed], [0, []]);
});

/**
 * One ended turn of a `kind` of review whose verdict is posted, ending `offset` ms into a look's period: its reviewer is closed once and in time, and nothing is sent. herdr reads the pane idle, so the port closes it,
 * while `settled` still calls it working (HEY-550).
 */
async function postedVerdictClosesInTime({ kind, offset }: Pick<EndedTurn, "kind" | "offset">): Promise<void> {
  const run = await board({ kind });
  await run.work();
  const endedAt = run.lastLookAt() + offset;
  const pull = present(run.host.pullAt(run.url), "the board's pull request");
  pull.reviews = [...pull.reviews, { author: REVIEWER_LOGIN, state: kind === "first review" ? "APPROVED" : "CHANGES_REQUESTED", commit: HEAD, at: endedAt, body: "Review of #11: again" }];
  const closedAt: number[] = [];
  const { close } = run.reviewer;
  Object.assign(run.reviewer, { settled: async () => "working", close: async (...given: Parameters<typeof close>) => { closedAt.push(run.clock.now); run.reviewer.wrote(run.ref, null); return close(...given); } });
  for (let each = 0; each < 6; each += 1) await run.look("done", IDLE);
  assert.equal(closedAt.length, 1, `offset ${offset}: closed once`);
  assert.ok(closedAt[0] - endedAt <= LIMIT_MS, `offset ${offset}: ${closedAt[0] - endedAt} ms after the end`);
  assert.deepEqual(run.sent, []);
}

for (const kind of ["first review", "re-review"] as const) {
  test(`HEY-559: a ${kind} whose verdict is posted has its reviewer closed within a minute of the end of its turn, wherever in a look's period it ends`, async () => {
    for (const offset of OFFSETS_MS) await assert.doesNotReject(postedVerdictClosesInTime({ kind, offset }));
  });
}

test("HEY-559: a review whose verdict is posted and whose pane is gone already has what it left running ended by the sweep", async () => {
  const scope = "agent-org-run-reviewer_11-1797856724574.scope";
  const stopped: string[] = [];
  const run = await board({ runScopes: (session) => scopesOf({ scope, session, stopped }) });
  Object.assign(run.reviewer, { live: async () => false, seatLabelOf: () => "reviewer-11" });
  await run.work();
  const pull = present(run.host.pullAt(run.url), "the board's pull request");
  pull.reviews = [{ author: REVIEWER_LOGIN, state: "APPROVED", commit: HEAD, at: run.lastLookAt() }];
  for (let each = 0; each < 6; each += 1) await run.look("done", IDLE);
  assert.deepEqual(stopped, [scope]);
});

/** The seams of a host with the one `scope` of the board's herdr `session`, which tell `stopped` what was asked to stop. */
function scopesOf({ scope, session, stopped }: LeftScope): ScopeSeams {
  return {
    ...fakeHost({}).seams,
    isLoaded: async () => false,
    busctl: async (commandArguments) => { if (commandArguments.includes("StopUnit")) stopped.push(scope); },
    scopes: async () => stopped.includes(scope) ? [] : [{ name: scope, processes: 1, sessions: [session] }],
  };
}

test("HEY-559: the sweep leaves the reviewer of a merged pull request to its retire, though its verdict is posted", async () => {
  const run = await board();
  let asked = 0;
  Object.assign(run.reviewer, { close: async () => { asked += 1; return { state: "busy" }; } });
  await run.work();
  const pull = present(run.host.pullAt(run.url), "the board's pull request");
  Object.assign(pull, { state: "MERGED", reviews: [{ author: REVIEWER_LOGIN, state: "APPROVED", commit: HEAD, at: run.lastLookAt() }] });
  for (let each = 0; each < 6; each += 1) await run.look("done", IDLE);
  assert.equal(asked, 0);
});
