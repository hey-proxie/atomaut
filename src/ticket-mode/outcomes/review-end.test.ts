// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the reviewer's Codex sessions are fixture rollouts in a scratch folder; the queue is an in-memory store
import { test } from "node:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/tmp-fixture.ts";
import { recordReview, forgetPull } from "../pool-reviewers/pool-reviewers.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { latestOutcomes, outcomesPath, readOutcomes } from "./outcome-record.ts";
import { dayFolders, reviewerTurns } from "./reviewer-tokens.ts";
import type { HeldAt, ModelSpend, RolloutSession } from "./review-end.types.ts";
import { withoutKeys } from "../../lib/without-keys.ts";
import assert from "node:assert/strict";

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
    { timestamp: new Date(requests[0][0] - 1_000).toISOString(), type: "session_meta", payload: { cwd } },
    { timestamp: new Date(requests[0][0] - 1_000).toISOString(), type: "turn_context", payload: { model: "gpt-5.6-luna" } },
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
  rollout(run.codexSessions, "first", { cwd: `/home/agent/reviews/${LABEL}`, requests: [[T0 + 20 * MIN, 1_000, 400, 50], [T0 + 21 * MIN, 2_000, 1_500, 60]] });
  rollout(run.codexSessions, "other", { cwd: "/home/agent/reviews/reviewer-agent-org-8", requests: [[T0 + 20 * MIN, 9_999, 0, 9_999]] });
  await recordReview(run.ctx, { pr: PR, head: "h1", verdict: "not-convinced", posted: T0 + 22 * MIN });
  await recordReview(run.ctx, { pr: PR, head: "h1", verdict: "not-convinced", posted: T0 + 22 * MIN });
  now.at = T0 + 60 * MIN;
  (run.ctx.reviewerMemory.heads as Map<string, string>).set(LABEL, "h2");
  rollout(run.codexSessions, "first", { cwd: `/home/agent/reviews/${LABEL}`, requests: [[T0 + 20 * MIN, 1_000, 400, 50], [T0 + 21 * MIN, 2_000, 1_500, 60], [T0 + 50 * MIN, 3_000, 2_000, 70]] });
  await recordReview(run.ctx, { pr: PR, head: "h2", verdict: "convinced", posted: T0 + 51 * MIN });

  const [record] = latestOutcomes(readOutcomes(outcomesPath(run.stateDir)));
  assert.deepEqual(record.reviews?.map(({ head, verdict }) => [head, verdict]), [["h1", "not-convinced"], ["h2", "convinced"]], "both reviews, once each");
  assert.deepEqual(luna(record.reviews?.[0].tokens), [600 + 500, 400 + 1_500, 50 + 60], "the first review: its own seat's two requests, input less the cached part");
  assert.deepEqual(luna(record.reviews?.[1].tokens), [1_000, 2_000, 70], "the second: only the request made after the first was recorded");
  assert.deepEqual(luna(record.reviewerTokens), [2_100, 3_900, 180], "the record's reviewer total is both reviews");
  assert.deepEqual(record.prs, [PR]);
  assert.equal(run.queue().entries[0].outcomeRun?.reviews?.length, 2, "the queue keeps the reviews, so the next round's record carries them");
});

test("HEY-341: a finished review's tokens are recorded when the reviewer is torn down at the same time", async () => {
  const run = heldRun(new Map(), { at: T0 + 30 * MIN });
  run.ctx.reviewerMemory.looks.set(`${PR}@h1`, { at: T0 + 15 * MIN, body: "", seat: LABEL });
  rollout(run.codexSessions, "first", { cwd: `/home/agent/reviews/${LABEL}`, requests: [[T0 + 20 * MIN, 1_000, 400, 50]] });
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

test("A11-430: a reviewer's rollout with a broken line in its middle is unreadable, and one with a half-written last line is read", async () => {
  const directory = temporaryDirectory("codex-broken-");
  rollout(directory, "a", { cwd: `/r/${LABEL}`, requests: [[T0 + MIN, 10, 0, 1]] });
  const folder = join(directory, dayFolders(T0 + MIN, T0 + MIN)[1]);
  writeFileSync(join(folder, "rollout-a.jsonl"), `${JSON.stringify({ timestamp: new Date(T0).toISOString(), type: "session_meta", payload: { cwd: `/r/${LABEL}` } })}\n`
    + `${JSON.stringify({ timestamp: new Date(T0 + MIN).toISOString(), type: "token_usage_record", payload: { response_id: "r1", usage: { input_tokens: 10, output_tokens: 1 } } })}\n{"half`);
  assert.equal("turns" in await reviewerTurns({ dir: directory, label: LABEL, after: T0, now: T0 + 2 * MIN }), true, "a half-written last line is a live session's");
  writeFileSync(join(folder, "rollout-a.jsonl"), `${JSON.stringify({ timestamp: new Date(T0).toISOString(), type: "session_meta", payload: { cwd: `/r/${LABEL}` } })}\nnot json\n`
    + `${JSON.stringify({ timestamp: new Date(T0 + MIN).toISOString(), type: "token_usage_record", payload: { response_id: "r1", usage: { input_tokens: 10, output_tokens: 1 } } })}\n`);
  const read = await reviewerTurns({ dir: directory, label: LABEL, after: T0, now: T0 + 2 * MIN });
  assert.match("unreadable" in read ? read.unreadable : "", /has a line that is not JSON/);
});

test("A11-430: a review appended to a batch-planned run's record keeps the batch the round's record named", async () => {
  const run = heldRun(new Map([[LABEL, "h1"]]), { at: T0 + 30 * MIN });
  const [entry] = run.queue().entries;
  run.ctx.store.set({ entries: [{ ...entry, outcomeRun: { ...entry.outcomeRun, batch: { id: "batch-1", share: 2, of: 3 } } }] } as unknown as Queue);
  rollout(run.codexSessions, "first", { cwd: `/home/agent/reviews/${LABEL}`, requests: [[T0 + 20 * MIN, 1_000, 400, 50]] });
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
async function loggedBy(work: () => Promise<void>): Promise<string[]> {
  const written: string[] = [];
  await runThenRestore(work, keepStandardError(written));
  return written.filter((line) => line.includes("reviewer's tokens"));
}

/** Runs `work`, then `restore`, whether it threw or not. */
async function runThenRestore(work: () => Promise<void>, restore: () => void): Promise<void> {
  try {
    await work();
  } finally {
    restore();
  }
}

/** Keeps each line written to standard error in `written`, until the function it answers is called. */
function keepStandardError(written: string[]): () => void {
  const { write } = process.stderr;
  process.stderr.write = ((chunk: string) => { written.push(String(chunk).trimEnd()); return true; }) as typeof write;
  return () => { process.stderr.write = write; };
}

/**
 * `ctx` with a reviewer port that names `label` as the seat of every pull request.
 * @param ctx the pool context
 * @param label the seat's name
 */
const namingSeat = (ctx: PoolContext, label: string): PoolContext => ({ ...ctx, reviewer: { seatLabelOf: () => label } }) as unknown as PoolContext;

/** The one review on the latest record under `stateDir`. */
const reviewOn = (stateDir: string) => latestOutcomes(readOutcomes(outcomesPath(stateDir)))[0].reviews?.[0];

const SEEN = { pr: PR, head: "h1", verdict: "convinced", posted: T0 + 22 * MIN };

test("HEY-407: a merged pull request whose reviewer was retired before the run had a record still gets its review's tokens", async () => {
  const run = heldRun(new Map([[LABEL, "h1"]]), { at: T0 + 30 * MIN });
  const ctx = { ...namingSeat(run.ctx, LABEL), closing: new Map(), reviewerStarted: new Set([`${PR}@h1`]), reviewerDropped: new Set(), reviewerResumed: new Set(), reviewerReposts: new Map(), reviewerRereviewed: new Set() } as unknown as PoolContext;
  Object.assign(ctx.reviewerMemory, { unclaimed: new Map(), carried: new Map() });
  ctx.reviewerMemory.looks.set(`${PR}@h1`, { at: T0 + 15 * MIN, body: "", seat: LABEL });
  rollout(run.codexSessions, "first", { cwd: `/home/agent/reviews/${LABEL}`, requests: [[T0 + 20 * MIN, 1_000, 400, 50]] });
  const [entry] = run.queue().entries;
  run.ctx.store.set({ entries: [withoutKeys(entry, "outcomeRun")] } as unknown as Queue);
  await recordReview(ctx, SEEN);
  assert.deepEqual(readOutcomes(outcomesPath(run.stateDir)), [], "the round has not ended");

  (ctx.reviewerMemory.heads as Map<string, string>).delete(LABEL);
  forgetPull(ctx, PR);
  assert.equal(ctx.reviewerMemory.looks.size, 0);
  run.ctx.store.set({ entries: [entry] } as unknown as Queue);
  await recordReview(ctx, SEEN);
  assert.equal(reviewOn(run.stateDir)?.unread, undefined);
  assert.equal(reviewOn(run.stateDir)?.tokens?.["gpt-5.6-luna"]?.output, 50);
});

test("HEY-407: a review with no session on disk is recorded as unknown, on a line at level info", async () => {
  const run = heldRun(new Map(), { at: T0 + 30 * MIN });
  const lines = await loggedBy(() => recordReview(namingSeat(run.ctx, LABEL), SEEN));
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
  writeFileSync(file, `${JSON.stringify({ type: "session_meta", payload: { cwd: `/r/${LABEL}` } })}\nnot json\n{}\n`);
  const lines = await loggedBy(() => recordReview(namingSeat(run.ctx, LABEL), SEEN));
  assert.match(lines[0] ?? "", /has a line that is not JSON$/);
});

test("HEY-407: a session of the same pull request number in another repository is never read", async () => {
  const run = heldRun(new Map(), { at: T0 + 30 * MIN });
  for (const other of ["reviewer-7", "reviewer-other-7"]) rollout(run.codexSessions, other, { cwd: `/home/agent/reviews/${other}`, requests: [[T0 + 20 * MIN, 9_999, 0, 9_999]] });
  await recordReview(namingSeat(run.ctx, LABEL), SEEN);
  assert.match(reviewOn(run.stateDir)?.unread ?? "", /no Codex turn of reviewer-agent-org-7/);
  assert.equal(reviewOn(run.stateDir)?.tokens, undefined);
});

test("HEY-407: a review seen again at another head with the same posted time adds no second record, and one posted at another time is recorded", async () => {
  const run = heldRun(new Map([[LABEL, "h1"]]), { at: T0 + 30 * MIN });
  await recordReview(namingSeat(run.ctx, LABEL), SEEN);
  await recordReview(namingSeat(run.ctx, LABEL), { ...SEEN, head: "h2" });
  assert.deepEqual(run.queue().entries[0].outcomeRun?.reviews?.map(({ head }) => head), ["h1"]);
  await recordReview(namingSeat(run.ctx, LABEL), { ...SEEN, head: "h2", posted: T0 + 23 * MIN });
  assert.deepEqual(run.queue().entries[0].outcomeRun?.reviews?.map(({ head }) => head), ["h1", "h2"]);
});

test("HEY-407: a Claude Code review first seen after its head moved is unread for that reason, and takes no Codex turn of the seat", async () => {
  const run = heldRun(new Map(), { at: T0 + 30 * MIN });
  rollout(run.codexSessions, "first", { cwd: `/home/agent/reviews/${LABEL}`, requests: [[T0 + 20 * MIN, 1_000, 400, 50]] });
  const reviews = [{ author: "r", state: "APPROVED", commit: "h1", at: SEEN.posted, body: "**Review**\n\nReviewed by: Claude Code (sonnet)" }];
  const ctx = { ...namingSeat(run.ctx, LABEL), codeHost: { peekReviewState: () => ({ reviews }) } } as unknown as PoolContext;
  await recordReview(ctx, { ...SEEN, head: "h2" });
  assert.equal(reviewOn(run.stateDir)?.unread, "the review ran on Claude Code, whose tokens are not counted");
  assert.equal(reviewOn(run.stateDir)?.tokens, undefined);
});
