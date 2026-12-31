import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { withoutKeys } from "../../lib/values/without-keys.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { forgetPull } from "../pool-reviewers/pool-reviewers/release.ts";
import { recordReview } from "../pool-reviewers/review-token-record.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { latestOutcomes, outcomesPath, readOutcomes } from "./outcome-record.ts";
import { reviewEndOf } from "./review-end.ts";
import type { AsyncWork, HeldAt, ModelSpend, Restore, RolloutSession } from "./review-end.types.ts";
import { dayFolders, reviewerTurns } from "./reviewer-tokens.ts";

const PR = "https://github.com/a11ign/agent-org/pull/7";
const LABEL = "reviewer-agent-org-7";
const T0 = Date.parse("2026-11-10T10:00:00Z");
const MIN = 60_000;

/**
 * The gpt-5.6-luna tokens of a review, as the rate of its model reads them. PURE.
 * @param tokens the review's tokens, by model
 */
const luna = (tokens: Record<string, ModelSpend> | undefined) => [tokens?.["gpt-5.6-luna"]?.input, tokens?.["gpt-5.6-luna"]?.cacheRead, tokens?.["gpt-5.6-luna"]?.output];

/**
 * A Codex rollout of a reviewer that ran in `cwd`, with one request per `[at, input, cached, output]`, written in the date folder of its first request.
 *
 * @param directory the folder the Codex sessions are written in
 * @param name the rollout's name, after `rollout-`
 * @param session the reviewer's session: where it ran, and its requests
 * @param session.cwd the folder the reviewer's session ran in
 * @param session.requests the requests: when each was made, and its input, cached input and output tokens
 */
function rollout(directory: string, name: string, session: RolloutSession): void {
  const { cwd, requests } = session;
  const folder = join(directory, dayFolders(requests[0][0], requests[0][0])[1]);
  mkdirSync(folder, { recursive: true });
  const lines = [
    { timestamp: new Date(requests[0][0] - 1000).toISOString(), type: "session_meta", payload: { cwd } },
    { timestamp: new Date(requests[0][0] - 1000).toISOString(), type: "turn_context", payload: { model: "gpt-5.6-luna" } },
    ...requests.map(([at, input, cached, output], index) => ({ timestamp: new Date(at).toISOString(), type: "token_usage_record",
      payload: { response_id: `${name}-${index}`, usage: { input_tokens: input, cached_input_tokens: cached, output_tokens: output } } })),
  ];
  writeFileSync(join(folder, `rollout-${name}.jsonl`), `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`);
}

/**
 * A pool context holding one finished run of A11-7 whose first round has ended, with the reviewer's seat for `head` remembered.
 *
 * @param heads the head each reviewer seat last reviewed, by its label
 * @param now a clock the pool context reads, which the test moves on
 * @param now.at the time in milliseconds the pool context reads
 */
function heldRun(heads: ReadonlyMap<string, string>, now: HeldAt) {
  const stateDirectory = temporaryDirectory("review-end-");
  const codexSessions = temporaryDirectory("codex-sessions-");
  const entry = {
    ticket: { key: "A11-7", labels: [{ name: "Feature" }] }, model: "opus", effort: "high", repos: ["agent-org"], phase: "finished",
    outcome: { kind: "ready-pr", prs: [{ repo: "a11ign/agent-org", url: PR }] },
    outcomeRun: { since: T0, rounds: [{ startedAt: T0, endedAt: T0 + 10 * MIN, outcome: "ready-pr", tokens: { "claude-opus-5-5": { input: 1, output: 1, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0 } } }] },
  } as unknown as Entry;
  let queue = { entries: [entry] } as unknown as Queue;
  const context = { settings: { stateDir: stateDirectory }, codexSessions, now: () => now.at, reviewerMemory: { heads: new Map(heads), looks: new Map() },
    store: { get: () => queue, set: (next: Queue) => { queue = next; } } } as unknown as PoolContext;
  return { ctx: context, stateDir: stateDirectory, codexSessions, queue: () => queue };
}

test("A11-430: a pull request the reviewer reviewed twice leaves both reviews' tokens on the run's outcome record, each turn in the review that made it", async () => {
  const now = { at: T0 + 30 * MIN };
  const run = heldRun(new Map([[LABEL, "h1"]]), now);
  rollout(run.codexSessions, "first", { cwd: `/home/agent/reviews/${LABEL}`, requests: [[T0 + 20 * MIN, 1000, 400, 50], [T0 + 21 * MIN, 2000, 1500, 60]] });
  rollout(run.codexSessions, "other", { cwd: "/home/agent/reviews/reviewer-agent-org-8", requests: [[T0 + 20 * MIN, 9999, 0, 9999]] });
  await recordReview(run.ctx, { pr: PR, head: "h1", verdict: "not-convinced", posted: T0 + 22 * MIN });
  await recordReview(run.ctx, { pr: PR, head: "h1", verdict: "not-convinced", posted: T0 + 22 * MIN });
  now.at = T0 + 60 * MIN;
  (run.ctx.reviewerMemory.heads as Map<string, string>).set(LABEL, "h2");
  rollout(run.codexSessions, "first", { cwd: `/home/agent/reviews/${LABEL}`, requests: [[T0 + 20 * MIN, 1000, 400, 50], [T0 + 21 * MIN, 2000, 1500, 60], [T0 + 50 * MIN, 3000, 2000, 70]] });
  await recordReview(run.ctx, { pr: PR, head: "h2", verdict: "convinced", posted: T0 + 51 * MIN });

  const [record] = latestOutcomes(readOutcomes(outcomesPath(run.stateDir)));
  assert.deepEqual(record.reviews?.map(({ head, verdict }) => [head, verdict]), [["h1", "not-convinced"], ["h2", "convinced"]], "both reviews, once each");
  assert.deepEqual(luna(record.reviews?.[0].tokens), [600 + 500, 400 + 1500, 50 + 60], "the first review: its own seat's two requests, input less the cached part");
  assert.deepEqual(luna(record.reviews?.[1].tokens), [1000, 2000, 70], "the second: only the request made after the first was recorded");
  assert.deepEqual(luna(record.reviewerTokens), [2100, 3900, 180], "the record's reviewer total is both reviews");
  assert.deepEqual(record.prs, [PR]);
  assert.equal(run.queue().entries[0].outcomeRun?.reviews?.length, 2, "the queue keeps the reviews, so the next round's record carries them");
});

test("HEY-341: a finished review's tokens are recorded when the reviewer is torn down at the same time", async () => {
  const run = heldRun(new Map(), { at: T0 + 30 * MIN });
  run.ctx.reviewerMemory.looks.set(`${PR}@h1`, { at: T0 + 15 * MIN, body: "", seat: LABEL });
  rollout(run.codexSessions, "first", { cwd: `/home/agent/reviews/${LABEL}`, requests: [[T0 + 20 * MIN, 1000, 400, 50]] });
  await recordReview(run.ctx, { pr: PR, head: "h1", verdict: "convinced", posted: T0 + 22 * MIN });
  const [record] = latestOutcomes(readOutcomes(outcomesPath(run.stateDir)));
  assert.equal(record.reviews?.[0].unread, undefined);
  assert.equal(record.reviews?.[0].tokens?.["gpt-5.6-luna"]?.output, 50);
});

test("A11-430: a review whose reviewer turns cannot be found is unread, never 0, and a run with no record yet gets none", async () => {
  const run = heldRun(new Map([[LABEL, "h1"]]), { at: T0 + 30 * MIN });
  await recordReview(run.ctx, { pr: PR, head: "h1", verdict: "convinced", posted: T0 + 22 * MIN });
  const [record] = latestOutcomes(readOutcomes(outcomesPath(run.stateDir)));
  assert.match(record.reviews?.[0].unread ?? "", /no Codex turn of reviewer-agent-org-7/);
  assert.equal(record.reviews?.[0].tokens, undefined);

  const fresh = heldRun(new Map([[LABEL, "h1"]]), { at: T0 + 30 * MIN });
  const unrecorded = withoutKeys(fresh.queue().entries[0], "outcomeRun");
  fresh.ctx.store.set({ entries: [unrecorded] } as unknown as Queue);
  await recordReview(fresh.ctx, { pr: PR, head: "h1", verdict: "convinced", posted: T0 + 22 * MIN });
  assert.deepEqual(readOutcomes(outcomesPath(fresh.stateDir)), [], "no round of the run has ended, so there is no record to add a review to");
});

const usageLine = (at: number, id: string) => JSON.stringify({ timestamp: new Date(at).toISOString(), type: "token_usage_record", payload: { response_id: id, usage: { input_tokens: 10, output_tokens: 1 } } });

/** A rollout of the seat under `directory` whose first line names its folder and whose other lines are `lines`. */
function writtenRollout(directory: string, lines: readonly string[]): void {
  const folder = join(directory, dayFolders(T0 + MIN, T0 + MIN)[1]);
  mkdirSync(folder, { recursive: true });
  const meta = JSON.stringify({ timestamp: new Date(T0).toISOString(), type: "session_meta", payload: { cwd: `/r/${LABEL}` } });
  writeFileSync(join(folder, "rollout-a.jsonl"), [meta, ...lines].join("\n"));
}

test("A11-430: a reviewer's rollout with a cut line is read and says so, and one that is mostly cut is unreadable", async () => {
  const directory = temporaryDirectory("codex-broken-");
  const read = () => reviewerTurns({ dir: directory, label: LABEL, after: T0, now: T0 + 2 * MIN });
  writtenRollout(directory, [usageLine(T0 + MIN, "r1"), "{\"half"]);
  const one = await read();
  assert.ok("turns" in one);
  assert.equal(one.turns.length, 1);
  assert.deepEqual(one.skipped?.map(({ line, canHoldUsage }) => [line, canHoldUsage]), [[3, true]]);
  writtenRollout(directory, ["not json", "not json", usageLine(T0 + MIN, "r1")]);
  const most = await read();
  assert.match("unreadable" in most ? most.unreadable : "", /cannot be read: 2 of its 4 lines are not JSON$/);
});

test("HEY-562: a review skips a cut line, records it as a lower bound and warns, and takes only the lines of its own window", async () => {
  const run = heldRun(new Map([[LABEL, "h1"]]), { at: T0 + 2 * MIN });
  const filler = Array.from({ length: 30 }, (_, index) => usageLine(T0 + MIN, `f${index}`));
  writtenRollout(run.codexSessions, ["{\"type\":\"event_msg\",\"x\":\"cut", ...filler, "{\"type\":\"token_usage_record\",\"x\":\"cut", usageLine(T0 + 3 * MIN, "late"), "{\"type\":\"token_usage_record\",\"x\":\"cut"]);
  const lines: string[] = [];
  await runThenRestore(() => recordReview(run.ctx, { pr: PR, head: "h1", verdict: "convinced", posted: T0 + MIN }), keepStandardError(lines));
  const [record] = latestOutcomes(readOutcomes(outcomesPath(run.stateDir)));
  assert.equal(record.reviews?.[0].skippedLines, 1, "the line before the window and the one after it are not this review's");
  assert.equal(record.reviews?.[0].lowerBound, true);
  assert.equal(record.lowerBound, true);
  assert.match(lines.join(""), /A11-7: the review of \S+: 1 line\(s\) of the transcript \S+rollout-a\.jsonl .*lower bound level=warn/);
});

test("HEY-562: a review whose only usage lines are cut is unread, on a line that states no info level", async () => {
  const run = heldRun(new Map([[LABEL, "h1"]]), { at: T0 + 2 * MIN });
  writtenRollout(run.codexSessions, [JSON.stringify({ timestamp: new Date(T0 + MIN).toISOString(), type: "turn_context", payload: {} }), ...Array.from({ length: 20 }, () => "{}"), "{\"type\":\"token_usage_record\",\"x\":\"cut"]);
  const read = await reviewerTurns({ dir: run.codexSessions, label: LABEL, after: T0, now: T0 + 2 * MIN });
  assert.match("unreadable" in read ? read.unreadable : "", /no Codex turn of .*, and 1 line\(s\) that are not JSON were skipped$/);
  assert.equal("noTurns" in read, false);
});

const oneTokenTurn = (id: string, at: number) => ({ id, at, model: "m", tokens: { input: 1, output: 1, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0 } });
const cutAt = (at: number) => ({ file: "r.jsonl", line: 1, at, canHoldUsage: true });

test("HEY-562: a review takes no turn or cut line from before the pull request's review recorded before it", () => {
  const [entry] = heldRun(new Map(), { at: T0 }).queue().entries;
  const earlier = { pr: PR, head: "h0", verdict: "not-convinced", posted: T0 + 10 * MIN, at: T0 + 10 * MIN };
  const reviewed = { ...entry, outcomeRun: { ...entry.outcomeRun, reviews: [earlier] } } as unknown as Entry;
  const read = { turns: [oneTokenTurn("a", T0 + 5 * MIN), oneTokenTurn("b", T0 + 15 * MIN)], skipped: [cutAt(T0 + 5 * MIN), cutAt(T0 + 15 * MIN)] };
  const review = reviewEndOf(reviewed, { pr: PR, head: "h1", verdict: "convinced", posted: T0 + 20 * MIN }, { read, now: T0 + 21 * MIN })?.outcomeRun.reviews?.[1];
  assert.deepEqual([review?.skippedLines, review?.tokens?.m?.input], [1, 1]);
});

test("A11-430: a review appended to a batch-planned run's record keeps the batch the round's record named", async () => {
  const run = heldRun(new Map([[LABEL, "h1"]]), { at: T0 + 30 * MIN });
  const [entry] = run.queue().entries;
  run.ctx.store.set({ entries: [{ ...entry, outcomeRun: { ...entry.outcomeRun, batch: { id: "batch-1", share: 2, of: 3 } } }] } as unknown as Queue);
  rollout(run.codexSessions, "first", { cwd: `/home/agent/reviews/${LABEL}`, requests: [[T0 + 20 * MIN, 1000, 400, 50]] });
  await recordReview(run.ctx, { pr: PR, head: "h1", verdict: "convinced", posted: T0 + 22 * MIN });
  const [record] = latestOutcomes(readOutcomes(outcomesPath(run.stateDir)));
  assert.deepEqual(record.batch, { id: "batch-1", share: 2, of: 3 });
});

test("HEY-397: a review that says Claude Code wrote it is unread for that reason, not for missing Codex turns", async () => {
  const run = heldRun(new Map([[LABEL, "h1"]]), { at: T0 + 30 * MIN });
  const posted = T0 + 22 * MIN;
  const reviews = [{ author: "r", state: "APPROVED", commit: "h1", at: posted, body: "**Review**\n\nReviewed by: Claude Code (sonnet)" }];
  const context = { ...run.ctx, codeHost: { peekReviewState: () => ({ reviews }) } } as unknown as PoolContext;
  await recordReview(context, { pr: PR, head: "h1", verdict: "convinced", posted });
  const [record] = latestOutcomes(readOutcomes(outcomesPath(run.stateDir)));
  assert.equal(record.reviews?.[0].unread, "the review ran on Claude Code, whose tokens are not counted");
});

/**
 * The lines about a reviewer's tokens the board logs while `work` runs.
 * @param work what is run with standard error kept
 */
async function loggedBy(work: AsyncWork): Promise<string[]> {
  const written: string[] = [];
  await runThenRestore(work, keepStandardError(written));
  return written.filter((line) => line.includes("reviewer's tokens"));
}

/** Runs `work`, then `restore`, whether it threw or not. */
async function runThenRestore(work: AsyncWork, restore: Restore): Promise<void> {
  try {
    await work();
  } finally {
    restore();
  }
}

/** Keeps each line written to standard error in `written`, until the function it answers is called. */
function keepStandardError(written: string[]): Restore {
  const { write } = process.stderr;
  process.stderr.write = ((chunk: string) => { written.push(chunk.trimEnd()); return true; }) as typeof write;
  return () => { process.stderr.write = write; };
}

/**
 * `context` with a reviewer port that names `LABEL` as the seat of every pull request.
 * @param context the pool context
 */
const namingSeat = (context: PoolContext): PoolContext => ({ ...context, reviewer: { seatLabelOf: () => LABEL } }) as unknown as PoolContext;

/** The one review on the latest record under `stateDirectory`. */
const reviewOn = (stateDirectory: string) => latestOutcomes(readOutcomes(outcomesPath(stateDirectory)))[0].reviews?.[0];

const SEEN = { pr: PR, head: "h1", verdict: "convinced", posted: T0 + 22 * MIN };

test("HEY-407: a merged pull request whose reviewer was retired before the run had a record still gets its review's tokens", async () => {
  const run = heldRun(new Map([[LABEL, "h1"]]), { at: T0 + 30 * MIN });
  const context = { ...namingSeat(run.ctx), closing: new Map(), reviewerStarted: new Set([`${PR}@h1`]), reviewerDropped: new Set(), reviewerResumed: new Set(), reviewerReposts: new Map(), reviewerRereviewed: new Set() } as unknown as PoolContext;
  Object.assign(context.reviewerMemory, { unclaimed: new Map(), carried: new Map() });
  context.reviewerMemory.looks.set(`${PR}@h1`, { at: T0 + 15 * MIN, body: "", seat: LABEL });
  rollout(run.codexSessions, "first", { cwd: `/home/agent/reviews/${LABEL}`, requests: [[T0 + 20 * MIN, 1000, 400, 50]] });
  const [entry] = run.queue().entries;
  run.ctx.store.set({ entries: [withoutKeys(entry, "outcomeRun")] } as unknown as Queue);
  await recordReview(context, SEEN);
  assert.deepEqual(readOutcomes(outcomesPath(run.stateDir)), [], "the round has not ended");

  (context.reviewerMemory.heads as Map<string, string>).delete(LABEL);
  forgetPull(context, PR);
  assert.equal(context.reviewerMemory.looks.size, 0);
  run.ctx.store.set({ entries: [entry] } as unknown as Queue);
  await recordReview(context, SEEN);
  assert.equal(reviewOn(run.stateDir)?.unread, undefined);
  assert.equal(reviewOn(run.stateDir)?.tokens?.["gpt-5.6-luna"]?.output, 50);
});

test("HEY-407: a review with no session on disk is recorded as unknown, on a line at level info", async () => {
  const run = heldRun(new Map(), { at: T0 + 30 * MIN });
  const lines = await loggedBy(() => recordReview(namingSeat(run.ctx), SEEN));
  assert.match(reviewOn(run.stateDir)?.unread ?? "", /no Codex turn of reviewer-agent-org-7/);
  assert.equal(reviewOn(run.stateDir)?.tokens, undefined);
  assert.equal(lines.length, 1);
  assert.match(lines[0], / level=info$/);
});

test("HEY-407: a review whose pull request no reviewer names a seat for is recorded as unknown, on a line at level info", async () => {
  const run = heldRun(new Map(), { at: T0 + 30 * MIN });
  const lines = await loggedBy(() => recordReview(run.ctx, SEEN));
  assert.match(reviewOn(run.stateDir)?.unread ?? "", /holds no reviewer seat/);
  assert.equal(reviewOn(run.stateDir)?.tokens, undefined);
  assert.equal(lines.length, 1);
  assert.match(lines[0], / level=info$/);
});

test("HEY-407: a session of the seat that cannot be read still logs a line that states no info level", async () => {
  const run = heldRun(new Map(), { at: T0 + 30 * MIN });
  rollout(run.codexSessions, "first", { cwd: `/home/agent/reviews/${LABEL}`, requests: [[T0 + 20 * MIN, 10, 0, 1]] });
  const file = join(run.codexSessions, dayFolders(T0 + 20 * MIN, T0 + 20 * MIN)[1], "rollout-first.jsonl");
  writeFileSync(file, `${JSON.stringify({ type: "session_meta", payload: { cwd: `/r/${LABEL}` } })}\nnot json\nnot json\n`);
  const lines = await loggedBy(() => recordReview(namingSeat(run.ctx), SEEN));
  assert.match(lines[0] ?? "", /cannot be read: 2 of its 3 lines are not JSON$/);
});

test("HEY-407: a session of the same pull request number in another repository is never read", async () => {
  const run = heldRun(new Map(), { at: T0 + 30 * MIN });
  for (const other of ["reviewer-7", "reviewer-other-7"]) rollout(run.codexSessions, other, { cwd: `/home/agent/reviews/${other}`, requests: [[T0 + 20 * MIN, 9999, 0, 9999]] });
  await recordReview(namingSeat(run.ctx), SEEN);
  assert.match(reviewOn(run.stateDir)?.unread ?? "", /no Codex turn of reviewer-agent-org-7/);
  assert.equal(reviewOn(run.stateDir)?.tokens, undefined);
});

test("HEY-407: a review seen again at another head with the same posted time adds no second record, and one posted at another time is recorded", async () => {
  const run = heldRun(new Map([[LABEL, "h1"]]), { at: T0 + 30 * MIN });
  await recordReview(namingSeat(run.ctx), SEEN);
  await recordReview(namingSeat(run.ctx), { ...SEEN, head: "h2" });
  assert.deepEqual(run.queue().entries[0].outcomeRun?.reviews?.map(({ head }) => head), ["h1"]);
  await recordReview(namingSeat(run.ctx), { ...SEEN, head: "h2", posted: T0 + 23 * MIN });
  assert.deepEqual(run.queue().entries[0].outcomeRun?.reviews?.map(({ head }) => head), ["h1", "h2"]);
});

test("HEY-407: a Claude Code review first seen after its head moved is unread for that reason, and takes no Codex turn of the seat", async () => {
  const run = heldRun(new Map(), { at: T0 + 30 * MIN });
  rollout(run.codexSessions, "first", { cwd: `/home/agent/reviews/${LABEL}`, requests: [[T0 + 20 * MIN, 1000, 400, 50]] });
  const reviews = [{ author: "r", state: "APPROVED", commit: "h1", at: SEEN.posted, body: "**Review**\n\nReviewed by: Claude Code (sonnet)" }];
  const context = { ...namingSeat(run.ctx), codeHost: { peekReviewState: () => ({ reviews }) } } as unknown as PoolContext;
  await recordReview(context, { ...SEEN, head: "h2" });
  assert.equal(reviewOn(run.stateDir)?.unread, "the review ran on Claude Code, whose tokens are not counted");
  assert.equal(reviewOn(run.stateDir)?.tokens, undefined);
});
