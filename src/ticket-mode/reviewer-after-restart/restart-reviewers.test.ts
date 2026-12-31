/** HEY-141: after a restart, every reviewer whose pane is gone is started again at once, and only the reviewer of a pull request's current head. HEY-550: so is one whose restored pane still reads working. */
import assert from "node:assert/strict";
import { utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import type { ListedAgent } from "../../agents/herdr-agents.ts";
import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { Review } from "../../plugins/contracts/code-host/review.types.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { createFakeReviewer } from "../../plugins/fakes/reviewer.ts";
import { REVIEW_LEASE_MS } from "../../ticket-port/review-claim.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { HandReviewRefusalError } from "../pool-reviewers/pool-review-by-hand/hand-refusal.ts";
import { loadReviewerGate, noReviewerMemory, REVIEWER_LOGIN, type ReviewerRef } from "../reviewer-port/reviewer-port.ts";
import { restartReviewersAfter } from "./restart-reviewers.ts";
import type { LostPull, RestartRead, RestartSeams, Started, Turn } from "./restart-reviewers.types.ts";

const REPO = "a11ign/nbl-ui-netbox";
const HEAD = "c0ffee00aaaaaaaa";
const EARLIER = "0ddba11bbbbbbbbb";
const NOW = 10_000_000;
/** herdr started 1000 s before now: the fake monotonic clock reads 5000 s, and herdr's start is at 4000 s on it. */
const MONOTONIC_US = 5_000_000_000;
const HERDR_STARTED_US = "4000000000";
const HERDR_STARTED_MS = NOW - 1_000_000;
const BEFORE = HERDR_STARTED_MS - 60_000;
const AFTER = HERDR_STARTED_MS + 60_000;
const HERDR: RestartRead = { restart: "herdr", herdrStartedAt: HERDR_STARTED_US };
const BOOT: RestartRead = { restart: "boot", herdrStartedAt: HERDR_STARTED_US };
const INSTANCE: RestartRead = { restart: "instance", herdrStartedAt: HERDR_STARTED_US };

const lostLine = ({ url, head }: LostPull, restart: string, who = "reviewer") =>
  `${url}: the ${who} for ${head.slice(0, 8)} lost its pane in the ${restart} restart, so a fresh reviewer was started at once`;

const turnLostLine = ({ url, head }: LostPull, restart: string, who = "reviewer") =>
  `${url}: the ${who} for ${head.slice(0, 8)} was started before the ${restart} restart, which ended its turn (its pane still read working), so a fresh reviewer was started at once`;

const BLOCK: Review = { author: REVIEWER_LOGIN, state: "CHANGES_REQUESTED", commit: HEAD, at: BEFORE - 1000 };

/** A reviewer started before herdr that reads working, `listed` by herdr for its seat in any way, is restarted once by the restart `read`, although a second pass is made. */
async function assertRestarted(read: RestartRead, listed: string | undefined): Promise<void> {
  const run = await world();
  const { url, head, key } = await startedPull(run, { listed });
  const review: RestartSeams["review"] = async (asked, how) => {
    run.memory.starts.push({ key, at: AFTER, restart: true });
    return run.seams.review(asked, how);
  };
  await restartReviewersAfter(run.ctx, read, { ...run.seams, review });
  await restartReviewersAfter(run.ctx, read, { ...run.seams, review });
  assert.deepEqual([run.reviewed, run.how], [[url], [{ turnLost: true }]]);
  assert.deepEqual(run.said, [turnLostLine({ url, head }, read.restart)]);
  assert.equal(run.listings.length, 2, "herdr is listed once for each pass");
}

/** A pool with a reviewer, and what one pass over it asked for and said. */
async function world() {
  await loadReviewerGate();
  const host = createFakeCodeHost();
  const reviewer = createFakeReviewer();
  await reviewer.load();
  const memory = noReviewerMemory();
  const context = { reviewer, reviewerStarted: memory.started, reviewerRereviewed: memory.rereviewed, reviewerReposts: memory.reposts, reviewerMemory: memory, reviewerFileHeads: new Map(), codeHost: host, now: () => NOW } as unknown as PoolContext;
  const asked = recorded();
  const pass = (read: RestartRead) => restartReviewersAfter(context, read, asked.seams);
  return { ...asked, host, reviewer, memory, ctx: context, pass };
}

/** What one pass asked for and said, and the herdr it asked. */
function recorded() {
  const reviewed: string[] = [];
  const rereviewed: string[] = [];
  const said: string[] = [];
  const how: object[] = [];
  const agents: ListedAgent[] = [];
  const listings: true[] = [];
  const seams: RestartSeams = {
    listing: async () => { listings.push(true); return agents; },
    review: async (url, asked) => { reviewed.push(url); how.push(asked); return { said: "restarted: started another" }; },
    rereview: async (url, asked) => { rereviewed.push(url); how.push(asked); return { said: "restarted: re-review of the block: started another" }; },
    oneAtATime: (_url, look) => look(),
    monotonicUs: () => MONOTONIC_US,
    log: (line) => { said.push(line); },
  };
  return { reviewed, rereviewed, said, how, agents, seams, listings };
}

/** Starts in `run` a reviewer for a new pull request, standing as `started` says. */
async function startedPull(run: Awaited<ReturnType<typeof world>>, started: Started = {}) {
  const number = run.memory.heads.size + 1;
  const { url } = run.host.seedPull(REPO, number, { head: HEAD.replace("c0", () => `c${number}`), trust: "inside", settled: true });
  const head = present(run.host.pullAt(url), "the pull request at the url").head;
  const ref = { pr: url, head };
  remember(run, ref, started);
  await startAs(run, ref, started.turn ?? "working");
  return { url, head, key: `${url}@${head}` };
}

/** Records in `run` the start of the reviewer of `pull` as `started` says: its look and seat, the reviews on the pull request and what herdr lists for the seat. */
function remember(run: Awaited<ReturnType<typeof world>>, pull: ReviewerRef, started: Started): void {
  const { at = BEFORE, listed, reviews = [] } = started;
  const seat = `reviewer-${run.memory.heads.size + 1}`;
  const key = `${pull.pr}@${pull.head}`;
  Object.assign(present(run.host.pullAt(pull.pr), "the pull request at the pull's url"), { reviews: reviews.map((review) => ({ ...review, commit: pull.head })) });
  run.memory.started.add(key);
  run.memory.looks.set(key, { at, body: "" });
  run.memory.heads.set(seat, pull.head);
  if (listed !== undefined) run.agents.push({ label: seat, status: listed });
}

/** Makes the reviewer of `pull` in `run` stand as `turn`; a `gone` one is never started. */
async function startAs(run: Awaited<ReturnType<typeof world>>, pull: ReviewerRef, turn: Turn): Promise<void> {
  if (turn === "gone") return;
  await run.reviewer.start(pull);
  if (turn === "ended") run.reviewer.wrote(pull, null);
}

test("HEY-550: on a herdr or boot restart, a reviewer started before herdr that reads working is restarted at once, once, whatever its pane shows, with its line", async () => {
  for (const read of [HERDR, BOOT]) for (const listed of ["working", "idle", "done", "unknown", undefined]) await assertRestarted(read, listed);
});

test("HEY-141: on a herdr restart, a working reviewer started after herdr is left alone", async () => {
  const run = await world();
  await startedPull(run, { at: AFTER, listed: "unknown" });
  await run.pass(HERDR);
  assert.deepEqual([run.reviewed, run.said], [[], []]);
});

test("HEY-550: a reviewer's start is the newest one counted for its head, so one started while herdr restarted is left alone", async () => {
  const run = await world();
  const under = await startedPull(run);
  run.memory.starts.push({ key: under.key, at: BEFORE, restart: false }, { key: under.key, at: AFTER, restart: true });
  const other = await startedPull(run);
  run.memory.starts.push({ key: under.key, at: AFTER, restart: false });
  await run.pass(HERDR);
  assert.deepEqual(run.reviewed, [other.url], "another head's start says nothing of this one");
});

test("HEY-550: a look later than every counted start is the reviewer's start, as when the board was replaced before counting it", async () => {
  const run = await world();
  const { key } = await startedPull(run, { at: AFTER });
  run.memory.starts.push({ key, at: BEFORE, restart: false });
  await run.pass(HERDR);
  assert.deepEqual(run.reviewed, []);
});

test("HEY-550: a restored pane that reads working over unseen word that no verdict can be given is left alone, and the word is kept", async () => {
  const run = await world();
  const { url, head, key } = await startedPull(run);
  const blocked = { fault: "environment", command: "pnpm test", reason: "The sandbox is read-only", at: AFTER } as const;
  run.reviewer.wroteBlock({ pr: url, head }, blocked);
  await run.pass(HERDR);
  assert.deepEqual(run.reviewed, []);
  assert.deepEqual(run.memory.reposts.get(key)?.blocked, blocked);
});

test("HEY-550: no working reviewer is taken as lost when herdr's start was never read, or nothing says when the reviewer started", async () => {
  const unread = await world();
  await startedPull(unread);
  await unread.pass({ restart: "herdr", herdrStartedAt: null });
  const unstarted = await world();
  const { key } = await startedPull(unstarted);
  unstarted.memory.looks.delete(key);
  await unstarted.pass(HERDR);
  assert.deepEqual([unread.reviewed, unstarted.reviewed], [[], []]);
});

test("HEY-141: on an instance restart, a gone or ended reviewer is restarted and a working one is not, whatever herdr lists", async () => {
  const run = await world();
  const gone = await startedPull(run, { turn: "gone" });
  const ended = await startedPull(run, { turn: "ended" });
  await startedPull(run, { listed: "unknown" });
  await run.pass(INSTANCE);
  assert.deepEqual([run.reviewed, run.how], [[gone.url, ended.url], [{}, {}]]);
});

test("HEY-141: on a herdr restart, a gone or ended reviewer is restarted whenever it was started", async () => {
  const run = await world();
  const gone = await startedPull(run, { turn: "gone", at: AFTER });
  const ended = await startedPull(run, { turn: "ended" });
  await run.pass(HERDR);
  assert.deepEqual(run.reviewed, [gone.url, ended.url]);
});

test("HEY-141: the gone reviewer of an earlier head restarts nothing, and a pull request with two started heads is restarted once, for its current one", async () => {
  const run = await world();
  const working = await startedPull(run, { at: AFTER });
  run.memory.started.add(`${working.url}@${EARLIER}`);
  await run.pass(HERDR);
  assert.deepEqual(run.reviewed, [], "the port reads gone for the earlier head, whose restart would retire the current head's reviewer");
  const gone = await startedPull(run, { turn: "gone" });
  run.memory.started.add(`${gone.url}@${EARLIER}`);
  await run.pass(HERDR);
  assert.deepEqual(run.reviewed, [gone.url]);
});

test("HEY-141: a head with a review posted is left alone", async () => {
  const run = await world();
  await startedPull(run, { turn: "gone", reviews: [BLOCK] });
  await startedPull(run, { turn: "gone", reviews: [{ ...BLOCK, state: "APPROVED" }] });
  await startedPull(run, { reviews: [{ ...BLOCK, state: "APPROVED" }] });
  await run.pass(HERDR);
  assert.deepEqual([run.reviewed, run.rereviewed, run.said], [[], [], []]);
});

test("HEY-141: a re-review of a block that herdr's restart cut short is started again as a re-review, and an instance restart, which takes no pane, starts none", async () => {
  const run = await world();
  const { url, head, key } = await startedPull(run, { turn: "gone", reviews: [BLOCK] });
  run.memory.rereviewed.add(key);
  await run.pass(INSTANCE);
  assert.deepEqual(run.rereviewed, []);
  await run.pass(HERDR);
  assert.deepEqual([run.reviewed, run.rereviewed], [[], [url]]);
  assert.deepEqual(run.said, [lostLine({ url, head }, "herdr", "re-reviewer")]);
});

test("HEY-550: a re-review whose restored pane reads working is started again as one, retired although it reads working", async () => {
  const run = await world();
  const { url, head, key } = await startedPull(run, { reviews: [BLOCK] });
  run.memory.rereviewed.add(key);
  await run.pass(HERDR);
  assert.deepEqual([run.rereviewed, run.how], [[url], [{ turnLost: true }]]);
  assert.deepEqual(run.said, [turnLostLine({ url, head }, "herdr", "re-reviewer")]);
});

test("HEY-145: a re-review whose look keeps the first one's time, long before herdr, is judged by when it was started, so one herdr's restart cut short is started again", async () => {
  const run = await world();
  const { url, key } = await startedPull(run, { turn: "gone", reviews: [{ ...BLOCK, at: 0 }] });
  const look = present(run.memory.looks.get(key), "the reviewer look recorded for the pull");
  run.memory.looks.set(key, { ...look, at: 1, startedAt: look.at });
  run.memory.rereviewed.add(key);
  await run.pass(HERDR);
  assert.deepEqual(run.rereviewed, [url]);
});

test("HEY-141: a re-review started a review's lease or more before herdr is taken to have ended, and so is one with herdr's start unread", async () => {
  const old = await world();
  const lost = await startedPull(old, { turn: "gone", at: HERDR_STARTED_MS - REVIEW_LEASE_MS, reviews: [{ ...BLOCK, at: 0 }] });
  old.memory.rereviewed.add(lost.key);
  await old.pass(HERDR);
  const unread = await world();
  const unknown = await startedPull(unread, { turn: "gone", reviews: [BLOCK] });
  unread.memory.rereviewed.add(unknown.key);
  await unread.pass({ restart: "herdr", herdrStartedAt: null });
  assert.deepEqual([old.rereviewed, unread.rereviewed], [[], []]);
});

test("HEY-141: a head whose verdict the door would not post waits on a person's answer, and gets no reviewer", async () => {
  const run = await world();
  const { key } = await startedPull(run, { turn: "gone" });
  run.memory.looks.set(key, { at: BEFORE, body: "", asked: "needs a decision" });
  await run.pass(HERDR);
  assert.deepEqual(run.reviewed, []);
});

test("HEY-141: a re-review that wrote a verdict since it started ran to its end, and one the block came after is over", async () => {
  const concluded = await world();
  const refused = await startedPull(concluded, { turn: "ended", reviews: [BLOCK] });
  concluded.memory.rereviewed.add(refused.key);
  const file = join(temporaryDirectory("refused-verdict-"), "REFUSED_verdict.md");
  writeFileSync(file, "not convinced");
  utimesSync(file, BEFORE / 1000 + 1, BEFORE / 1000 + 1);
  concluded.reviewer.wrote({ pr: refused.url, head: refused.head }, file);
  await concluded.pass(HERDR);
  const over = await world();
  const answered = await startedPull(over, { turn: "gone", reviews: [{ ...BLOCK, at: BEFORE + 1000 }] });
  over.memory.rereviewed.add(answered.key);
  await over.pass(HERDR);
  assert.deepEqual([concluded.rereviewed, over.rereviewed], [[], []]);
});

test("HEY-141: a refusal to start, or a pull request that cannot be read, is one line, and the others are still restarted", async () => {
  const run = await world();
  const closed = await startedPull(run, { turn: "gone" });
  const unread = await startedPull(run, { turn: "gone" });
  const fine = await startedPull(run, { turn: "gone" });
  const read = run.host.readReviewState.bind(run.host);
  const context = { ...run.ctx, codeHost: { ...run.host, readReviewState: async (url: string) => (url === unread.url ? null : read(url)) } } as PoolContext;
  const review = async (url: string) => {
    if (url === closed.url) throw new HandReviewRefusalError(409, `${url} is closed, so nothing reviews it`);
    return run.seams.review(url, {});
  };
  await restartReviewersAfter(context, INSTANCE, { ...run.seams, review });
  assert.deepEqual(run.reviewed, [fine.url]);
  assert.deepEqual(run.said, [
    `${closed.url}: its reviewer was not restarted after the instance restart, and is left to the sweep: ${closed.url} is closed, so nothing reviews it`,
    `${unread.url}: its reviewer was not restarted after the instance restart, and is left to the sweep: the pull request could not be read`,
    lostLine(fine, "instance"),
  ]);
});

test("HEY-141: a start that answers without restarting is said in its own words", async () => {
  const run = await world();
  const { url } = await startedPull(run, { turn: "gone" });
  await restartReviewersAfter(run.ctx, INSTANCE, { ...run.seams, review: async () => ({ said: "already reviewed" }) });
  assert.deepEqual(run.said, [`${url}: already reviewed`]);
});

test("HEY-141: a pool with no reviewer, or with none started, asks herdr nothing and starts nothing", async () => {
  const run = await world();
  await run.pass(HERDR);
  await startedPull(run, { turn: "gone" });
  await restartReviewersAfter({ ...run.ctx, reviewer: undefined }, HERDR, run.seams);
  assert.deepEqual([run.reviewed, run.listings.length], [[], 0]);
});

test("HEY-141: a second restart is looked at after the first has ended, never beside it", async () => {
  const run = await world();
  const { url } = await startedPull(run, { turn: "gone" });
  const order: string[] = [];
  const { promise: released, resolve: release }: PromiseWithResolvers<void> = Promise.withResolvers();
  const review = async () => {
    order.push("start");
    await released;
    order.push("end");
    await run.reviewer.start({ pr: url, head: present(run.host.pullAt(url), "the pull request at the url").head });
    return { said: "restarted: started another" };
  };
  const first = run.pass(HERDR);
  const slow = restartReviewersAfter(run.ctx, INSTANCE, { ...run.seams, review });
  await first;
  const third = restartReviewersAfter(run.ctx, INSTANCE, { ...run.seams, review });
  release();
  await Promise.all([slow, third]);
  assert.deepEqual(order, ["start", "end"], "the third pass read the reviewer the second started, and started none");
});

/** A reviewer of `run` that ended having written a verdict file at `writtenAt` (epoch ms). */
async function endedWithVerdict(run: Awaited<ReturnType<typeof world>>, writtenAt: number) {
  const pull = await startedPull(run, { turn: "ended" });
  const file = join(temporaryDirectory("written-verdict-"), "verdict.md");
  writeFileSync(file, "convinced");
  utimesSync(file, writtenAt / 1000, writtenAt / 1000);
  run.reviewer.wrote({ pr: pull.url, head: pull.head }, file);
  return { ...pull, file };
}

test("HEY-145: a verdict an earlier reviewer of the re-review wrote is not posted as the lost stand-in's", async () => {
  const run = await world();
  const { url, key } = await endedWithVerdict(run, BEFORE + 1000);
  run.memory.looks.set(key, { at: BEFORE, startedAt: BEFORE + 2000, body: "" });
  await run.pass(HERDR);
  assert.deepEqual(run.reviewed, [url]);
});

test("HEY-141: a verdict written since the reviewer started is posted through the door, and no fresh reviewer is started", async () => {
  const run = await world();
  const { url, head, file } = await endedWithVerdict(run, BEFORE + 1000);
  await run.pass(HERDR);
  assert.deepEqual(run.reviewer.reposted, [{ ref: { pr: url, head }, file }]);
  assert.deepEqual(run.reviewed, []);
  assert.deepEqual(run.said, [`${url}: the reviewer for ${head.slice(0, 8)} lost its pane in the herdr restart after it wrote its verdict, which is posted`]);
});

test("HEY-141: a fresh reviewer is started where the door refuses the written verdict, and where the file is an earlier start's", async () => {
  const run = await world();
  const refused = await endedWithVerdict(run, BEFORE + 1000);
  const earlier = await endedWithVerdict(run, BEFORE - 1000);
  Object.assign(present(run.ctx.reviewer, "the context's reviewer for the run"), { repostVerdict: async () => ({ refusal: "the head moved", final: true }) });
  await run.pass(HERDR);
  assert.deepEqual(run.reviewed, [refused.url, earlier.url]);
});

test("HEY-141: a head the pool gave up on keeps its scheduled retry, unless its restored pane reads working, which would hold the retry off", async () => {
  const run = await world();
  const ended = await startedPull(run, { turn: "ended" });
  const restored = await startedPull(run, { listed: "unknown" });
  for (const { key } of [ended, restored]) run.memory.reposts.set(key, { attempts: 3, reason: "no verdict", retryAt: NOW + 60_000 });
  await run.pass(HERDR);
  assert.deepEqual(run.reviewed, [restored.url]);
});

test("HEY-141: the question and the restart are one look at the pull request", async () => {
  const run = await world();
  await startedPull(run, { turn: "gone" });
  const order: string[] = [];
  const oneAtATime: RestartSeams["oneAtATime"] = async (_url, look) => {
    order.push("held");
    const done = await look();
    order.push("let go");
    return done;
  };
  await restartReviewersAfter(run.ctx, INSTANCE, { ...run.seams, oneAtATime, review: async () => { order.push("restarted"); return { said: "restarted: again" }; } });
  assert.deepEqual(order, ["held", "restarted", "let go"]);
});

test("HEY-250: a head whose refusal over an earlier block is recorded has no pane left, and is not taken as lost", async () => {
  const run = await world();
  const { key } = await startedPull(run, { turn: "gone", listed: "unknown" });
  run.memory.looks.set(key, { at: BEFORE, body: "", refusedOver: EARLIER });
  await run.pass(HERDR);
  assert.deepEqual([run.reviewed, run.said], [[], []]);
});

test("HEY-275: a reviewer that ended with word that it could give no verdict is not taken as lost, whether a sweep has seen it or not", async () => {
  const run = await world();
  const [seen, unseen] = [await startedPull(run, { turn: "ended" }), await startedPull(run, { turn: "ended" })];
  const blocked = { fault: "environment", command: "pnpm test", reason: "The sandbox is read-only", at: AFTER } as const;
  run.memory.reposts.set(seen.key, { attempts: 0, blocked });
  run.reviewer.wroteBlock({ pr: unseen.url, head: unseen.head }, blocked);
  await run.pass(HERDR);
  assert.deepEqual([run.reviewed, run.rereviewed], [[], []]);
  assert.deepEqual(run.memory.reposts.get(unseen.key)?.blocked, blocked);
});
