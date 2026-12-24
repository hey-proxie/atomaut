// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the code host, the reviewer, herdr and the clock are all injected fakes; nothing is spawned
/**
 * A re-review that ended without posting its verdict is retried (HEY-145): its verdict file posted again, its reviewer prompted, a fresh re-review started, and a retry scheduled
 *
 * Built on `pool-standoff-fixture.ts`, a pool over `pool-fixture.ts` and the in-memory code host and reviewer: the run NBF-1 holds a pull request the reviewer blocked, and the worker's reply has had the head re-reviewed. A verdict
 * file is a real file whose time of writing is set against the fixture's clock, since that time is what tells the re-review's file from the first review's.
 */
import { utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import { tmpDir } from "../../lib/tmp-fixture.ts";
import type { HostView } from "../host-pressure/admission.ts";
import { FLOOR, GB, hostSample } from "../host-pressure/samples.test.support.ts";
import { VERDICT_RETRY_MS } from "./pool-reviewers.ts";
import { BODY, clock, HEAD, MINUTE, refusedFile, settled, standoffRun } from "../pool/standoff/pool-standoff-fixture.ts";
import { readReviewerMemory, REVIEWER_LOGIN, reviewerMemoryPath } from "../reviewer-port/reviewer-port.ts";

/** What the worker's reply says, which summons the re-review. */
const REPLY = "That is not a defect in this diff: the bundle was 340 KB before it.";

/** The reviewer's `needs a decision` verdict, as it posts it and as it writes it. */
const QUESTION = `**Review of #1 at \`${HEAD}\`, by reviewer-1: needs a decision (CI run 41)**\n\nShould the bundle limit be 400 KB?\n`;

/** A verdict file holding `text`, written at `at` on the fixture's clock. */
function verdictFile(text: string, at: number = clock.ms): string {
  const file = join(tmpDir("rereview-verdict-"), "verdict.md");
  writeFileSync(file, text);
  utimesSync(file, new Date(at), new Date(at));
  return file;
}

type Run = Awaited<ReturnType<typeof standoffRun>>;

/** A re-review that ended with no file, was prompted, and whose fresh re-review also ended with none: the pool has given up on it. */
async function givenUp() {
  const run = await rereviewing();
  run.ended();
  await run.sweep();
  await run.sweep();
  run.ended();
  await run.sweep();
  assert.equal(run.reviewer.started.length, 3, "the one fresh re-review");
  return run;
}

/** A run whose blocked head, set up as `options` say, is being re-reviewed for the worker's reply, with what the tests read of it. */
async function rereviewing(options: Parameters<typeof standoffRun>[0] = {}) {
  const run = await standoffRun(options);
  await run.startRereview(REPLY);
  assert.equal(run.reviewer.started.length, 2, "the first review, and the re-review of the same head");
  return { ...run, ...readers(run) };
}

/** What a test reads of a `run`: the sweep a minute on, the re-reviewer's end, and what the pool keeps on disk. */
function readers(run: Run) {
  const { pull } = run;
  const key = `${run.url}@${HEAD}`;
  const sweep = async () => { clock.ms += MINUTE; await run.pool.reviewNewHeads(); };
  return {
    key,
    sweep,
    ended: (file: string | null = null) => run.reviewer.wrote(run.ref, file),
    memory: () => readReviewerMemory(reviewerMemoryPath(run.fixture.settings.stateDir)).memory,
    post: (state: string, body = "") => { pull.reviews = [...pull.reviews, { author: REVIEWER_LOGIN, state, commit: HEAD, at: clock.ms, body }]; },
  };
}

test("HEY-145: a re-review's unposted verdict file is reposted", async () => {
  const { reviewer, ref, sweep, ended, memory, key, entry } = await rereviewing();
  const file = verdictFile(refusedFile("convinced"));
  ended(file);
  await sweep();
  assert.deepEqual(reviewer.reposted, [{ ref, file }], "the file is posted through the door");
  assert.equal(memory().reposts.get(key)?.since, memory().looks.get(key)?.at, "and the attempt is kept as the re-review's");
  assert.equal(entry().rounds, 1);
  await settled();
});

test("HEY-145: a re-review with no verdict file is prompted, then re-reviewed afresh, counting no round", async () => {
  const { reviewer, ref, sweep, ended, entry, memory, key } = await rereviewing();
  const summoned = reviewer.briefs[1]?.rereview;
  assert.equal(summoned?.replies[0]?.text, REPLY);
  ended();
  await sweep();
  assert.deepEqual(reviewer.reprompted, [ref], "prompted once");
  assert.deepEqual(reviewer.briefs[2]?.rereview, summoned, "with the re-review's brief");
  assert.deepEqual(reviewer.closed.length, 1, "only the first reviewer has been closed: the prompted one is kept");
  await sweep();
  assert.equal(reviewer.started.length, 3, "a fresh one");
  assert.deepEqual(reviewer.briefs[3]?.rereview, summoned, "a re-review again, told what summoned the first");
  assert.equal(entry().rounds, 1, "the round was counted when the first re-review started");
  assert.equal(memory().reposts.get(key)?.since, memory().looks.get(key)?.at, "the record is the fresh re-review's now");
  await sweep();
  assert.equal(reviewer.started.length, 3, "nothing while it works");
  assert.equal(reviewer.reprompted.length, 1);
  await settled();
});

test("HEY-145: a needs-a-decision re-review that ended unposted is retried", async () => {
  const descriptions = { "NBF-1": "## Decisions\n\n- The limit stands.\n" };
  const run = await standoffRun({ descriptions, first: { state: "COMMENTED", body: QUESTION } });
  await run.decide("## Decisions\n\n- The limit is 400 KB.\n");
  const { reviewer, pool, ref } = run;
  assert.equal(reviewer.started.length, 2, "the person's answer had the head re-reviewed");
  const { sweep, ended } = readers(run);
  ended();
  await sweep();
  assert.deepEqual(reviewer.reprompted, [ref]);
  await sweep();
  assert.equal(reviewer.started.length, 3);
  assert.equal(reviewer.briefs[3]?.rereview?.askedDecision, true);
  assert.deepEqual(reviewer.briefs[3]?.rereview, reviewer.briefs[1]?.rereview);
  await pool.reviewNewHeads();
  await settled();
});

test("HEY-145: a given-up re-review is retried at VERDICT_RETRY_MS", async () => {
  const { reviewer, pool, sweep, ended, entry, key, memory } = await rereviewing();
  const watch = async () => { clock.ms += MINUTE; await pool.watchFeedback(); await settled(); };
  ended();
  await sweep();
  await sweep();
  ended();
  await watch();
  const retryAt = clock.ms + VERDICT_RETRY_MS;
  assert.match(entry().verdictNotPosted ?? "", /^verdict not posted: the reviewer ended without writing a verdict file; the pool starts a fresh reviewer for it at /);
  assert.equal(entry().verdictRetryAt, retryAt);
  assert.equal(memory().reposts.get(key)?.retryAt, retryAt);
  assert.equal(reviewer.closed.length, 2, "a head with a retry scheduled keeps no pane");
  clock.ms = retryAt - 2 * MINUTE;
  await sweep();
  assert.equal(reviewer.started.length, 3, "not before its time");
  clock.ms = retryAt - MINUTE;
  await sweep();
  assert.equal(reviewer.started.length, 4, "a fresh re-review at the retry time");
  assert.equal(reviewer.briefs.at(-1)?.rereview?.replies[0]?.text, REPLY);
  assert.deepEqual(memory().reposts.get(key), { attempts: 0, since: memory().looks.get(key)?.at }, "its attempts counted from none");
  await settled();
});

test("HEY-145: the first review's verdict file is never reposted for a re-review", async () => {
  const firstReviewAt = 15 * MINUTE;
  const { reviewer, ref, sweep, ended } = await rereviewing();
  ended(verdictFile(refusedFile("not convinced"), firstReviewAt));
  await sweep();
  assert.deepEqual(reviewer.reposted, []);
  assert.deepEqual(reviewer.reprompted, [ref], "it counts as no file");
  await settled();
});

test("HEY-145: a refused re-review stays a stand-off", async () => {
  const { reviewer, refuseRereview, sweep, entry, memory, key } = await rereviewing();
  await refuseRereview();
  await sweep();
  assert.equal(entry().standoff?.head, HEAD, "recorded as A11-290 records it");
  assert.deepEqual([reviewer.reposted, reviewer.reprompted, reviewer.started.length], [[], [], 2]);
  assert.equal(memory().reposts.has(key), false);
  assert.equal(reviewer.closed.length, 2, "and its reviewer is closed");
  await settled();
});

test("HEY-145: a repost the door refuses becomes a stand-off, with no retry scheduled", async () => {
  const { reviewer, sweep, ended, entry, memory, key } = await rereviewing();
  const refuse: typeof reviewer.repostVerdict = async (ref, file) => {
    reviewer.reposted.push({ ref, file });
    const copy = join(tmpDir("rereview-refused-"), "refused-verdict.md");
    writeFileSync(copy, refusedFile("not convinced"));
    utimesSync(copy, new Date(clock.ms), new Date(clock.ms));
    ended(copy);
    return { refusal: "NOT POSTED. #1 already has a review at an equal patch", final: true };
  };
  Object.assign(reviewer, { repostVerdict: refuse });
  ended(verdictFile(refusedFile("not convinced")));
  await sweep();
  assert.equal(reviewer.reposted.length, 1);
  assert.equal(entry().standoff?.head, HEAD);
  await sweep();
  assert.deepEqual([reviewer.reposted.length, reviewer.started.length, memory().reposts.has(key)], [1, 2, false]);
  await settled();
});

test("HEY-145: a review posted by the re-review clears its repost record", async () => {
  const { reviewer, sweep, ended, post, memory, key } = await rereviewing();
  ended();
  await sweep();
  assert.equal(memory().reposts.has(key), true);
  post("APPROVED");
  await sweep();
  assert.equal(memory().reposts.has(key), false);
  assert.deepEqual([reviewer.started.length, reviewer.reprompted.length, reviewer.closed.length], [2, 1, 2]);
  await settled();
});

test("HEY-145: a head that moves leaves the re-review's cycle and gets a first review", async () => {
  const { reviewer, pull, url, sweep, ended } = await rereviewing();
  ended();
  await sweep();
  pull.head = "h2";
  pull.body = BODY;
  await sweep();
  assert.deepEqual(reviewer.started.at(-1), { pr: url, head: "h2" });
  assert.equal(reviewer.briefs.at(-1)?.rereview, undefined);
  assert.equal(reviewer.reprompted.length, 1, "nothing more is asked of the old head");
  await settled();
});

test("HEY-145: a needs-a-decision verdict that repeats the standing question is on the pull request already", async () => {
  const descriptions = { "NBF-1": "## Decisions\n\n- The limit stands.\n" };
  const run = await standoffRun({ descriptions, first: { state: "COMMENTED", body: `${QUESTION}\n<!-- decided-by: reviewer -->` } });
  await run.decide("## Decisions\n\n- The limit is 400 KB.\n");
  const { sweep, ended, memory, key } = readers(run);
  ended(verdictFile(QUESTION));
  await sweep();
  assert.deepEqual([run.reviewer.reposted, run.reviewer.reprompted, run.reviewer.started.length], [[], [], 2]);
  assert.equal(memory().reposts.has(key), false);
  assert.equal(run.reviewer.closed.length, 2);
  let scans = 0;
  const scan = run.reviewer.verdictFileOf;
  Object.assign(run.reviewer, { verdictFileOf: (of: Parameters<typeof scan>[0]) => { scans += 1; return scan(of); } });
  await sweep();
  await sweep();
  assert.equal(scans, 0, "the checkout is not read again for it on every sweep");
  await settled();
});

test("HEY-145: a retry herdr refuses is scheduled again, and the refusal is not counted against the head", async () => {
  const { reviewer, sweep, key, memory } = await givenUp();
  const { retryAt, since } = memory().reposts.get(key)!;
  reviewer.refuseWith("herdr will not start an agent");
  clock.ms = retryAt!;
  await sweep();
  assert.equal(memory().reposts.get(key)?.retryAt, clock.ms + VERDICT_RETRY_MS);
  assert.equal(memory().reposts.get(key)?.since, since, "the record stays the earlier re-review's, whose look is put back");
  assert.equal(memory().looks.get(key)?.at, since);
  assert.equal(memory().refusals.has(key), false);
  await settled();
});

test("HEY-145: something new that answers the review after a give-up starts a re-review whose cycle starts over", async () => {
  const { reviewer, reply, sweep, ended, entry, memory, key } = await givenUp();
  assert.equal(memory().reposts.get(key)?.retryAt !== undefined, true);
  reply("Measured again: the limit was broken before this diff.", clock.ms / MINUTE);
  await sweep();
  assert.equal(reviewer.started.length, 4);
  assert.equal(entry().rounds, 2, "a new answer is one of the run's rounds");
  ended();
  await sweep();
  assert.equal(reviewer.reprompted.length, 2, "prompted again, as a new re-review is");
  assert.deepEqual(memory().reposts.get(key), { attempts: 1, reason: "the reviewer ended without writing a verdict file", since: memory().looks.get(key)?.at });
  await settled();
});

test("HEY-145: a fresh re-review waits while the run's worker is working", async () => {
  const { reviewer, fixture, entry, sweep, ended } = await rereviewing();
  const set = (more: Partial<ReturnType<typeof entry>>) => fixture.store.set({ ...fixture.store.get(), entries: [{ ...entry(), ...more }] });
  ended();
  await sweep();
  set({ phase: "running" });
  await sweep();
  assert.equal(reviewer.started.length, 2, "the worker may still be editing the description");
  assert.equal(reviewer.closed.length, 2, "and the prompted reviewer, of which nothing more is asked, is closed");
  set({ phase: "finished" });
  await sweep();
  assert.equal(reviewer.started.length, 3);
  await settled();
});

test("HEY-145: a head the deciding agent has, or has decided since the re-review started, gets no retry of that re-review", async () => {
  await assertNotRetried("with the deciding agent", { stage: "planner" });
  await assertNotRetried("decided", { stage: "worker", decidedAt: 32 * MINUTE });
});

/** Asserts, saying `why`, that a re-review whose head has the stand-off `standoff` is neither prompted nor started again. */
async function assertNotRetried(why: string, standoff: Readonly<{ stage: "planner" | "worker"; decidedAt?: number }>): Promise<void> {
  const { reviewer, fixture, url, entry, sweep, ended, memory, key } = await rereviewing();
  ended();
  const held = { url, head: HEAD, review: null, reasons: "over the limit", reply: REPLY, decisions: null, ...standoff };
  fixture.store.set({ ...fixture.store.get(), entries: [{ ...entry(), standoff: held }] });
  await sweep();
  await sweep();
  assert.deepEqual([reviewer.reprompted.length, reviewer.started.length, reviewer.closed.length, memory().reposts.has(key)], [0, 2, 2, false], why);
  await settled();
}

test("HEY-145: a re-review started after the deciding agent's decision is retried", async () => {
  const { reviewer, fixture, url, entry, sweep, ended } = await rereviewing();
  const decided = { url, head: HEAD, review: null, reasons: "over the limit", reply: REPLY, decisions: null, stage: "planned" as const, decidedAt: 25 * MINUTE };
  fixture.store.set({ ...fixture.store.get(), entries: [{ ...entry(), standoff: decided }] });
  ended();
  await sweep();
  assert.equal(reviewer.reprompted.length, 1);
  await settled();
});

/** A host with `free` GB available, one lease held, so it is not a host with nothing under way, which always starts one. */
const hostWith = (free: number): HostView => ({
  sample: hostSample({ at: clock.ms, availableBytes: free * GB + FLOOR }),
  state: { state: "calm", why: "nothing stalls", quiet: 0 },
  ledger: [{ id: "l", unit: null, name: "shell", jobs: 0, memoryBytes: 0, pid: 1, at: 0, baselineBytes: 0 }],
  peaks: {},
});

test("HEY-145: a fresh re-review the host has no room for closes the ended reviewer, and is started once it fits", async () => {
  const run = await rereviewing();
  const { reviewer, fixture, host, ended } = run;
  let view = hostWith(8);
  const pool = fixture.restart({ codeHost: host, reviewer, hostView: () => view });
  const sweep = async () => { clock.ms += MINUTE; await pool.reviewNewHeads(); };
  ended();
  await sweep();
  view = hostWith(0.5);
  await sweep();
  assert.deepEqual([reviewer.started.length, reviewer.closed.length], [2, 2]);
  view = hostWith(8);
  await sweep();
  assert.equal(reviewer.started.length, 3);
  await settled();
});

test("HEY-145: a reply posted while the unposted verdict is retried is still new to the re-review after it", async () => {
  const { reviewer, sweep, ended, reply, refuseRereview, entry, memory, key } = await rereviewing();
  const first = memory().looks.get(key)!;
  ended();
  await sweep();
  reply("Measured again: the limit was broken before this diff.", clock.ms / MINUTE);
  await sweep();
  assert.equal(reviewer.started.length, 3, "the fresh re-review, told what summoned the first");
  assert.equal(memory().looks.get(key)?.at, first.at, "it stands in for the first, so it keeps its look");
  assert.equal(memory().looks.get(key)?.startedAt, clock.ms);
  await refuseRereview();
  assert.equal(reviewer.started.length, 4, "the new reply has the head re-reviewed once more");
  assert.deepEqual(reviewer.briefs.at(-1)?.rereview?.replies.map(({ text }) => text), ["Measured again: the limit was broken before this diff."]);
  assert.equal(entry().rounds, 2, "as one of the run's rounds");
  await settled();
});
