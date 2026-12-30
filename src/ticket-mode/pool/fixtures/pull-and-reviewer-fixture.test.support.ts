/** The runs the watch, sweep and publish tests start from: approved, draft, ready, publishing and reviewed. */

import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { present } from "../../../lib/present.ts";
import { runStatus } from "../../board-view/pull-status-and-notes/status-and-holds.ts";
import type { Queue } from "../../queue/queue-entries-and-outcomes.ts";
import { approve, pauseQueue, queuePublish } from "../../queue/queue-transitions.ts";
import { recordPullHeads } from "../../queue/review/queue-pull-heads.ts";
import type { ReviewerPort } from "../../reviewer-port/reviewer-port.ts";
import { loadReviewerGate } from "../../reviewer-port/reviewer-port.ts";
import { herdrName, publishDirectory, ticketDirectory } from "../pool.ts";
import type { ApprovedRunGiven, ReadyRunGiven } from "./pull-and-reviewer-fixture.test.support.types.ts";
import { ghFor } from "./pull-and-reviewer-fixture/described-pulls.test.support.ts";
import { roundStarted, watchRound } from "./pull-and-reviewer-fixture/feedback-rounds.test.support.ts";
import { REVIEWING } from "./pull-and-reviewer-fixture/reviewer-port-fakes.test.support.ts";
import { setup } from "./run-setup-fixture.test.support.ts";
import type { World } from "./run-setup-fixture.types.ts";
import { approvedPr } from "./run-setup-fixture/pull-urls.test.support.ts";
import { spendNoOutcomeFallback } from "./run-setup-fixture/queue-store.test.support.ts";

/** A review run, NBF-1, that ended with no outcome after it was seen working, and parked: its worker waited by ending its turn (NBF-1463). */
export async function parkedReview() {
  const context = await approvedRun();
  context.status.set(herdrName("NBF-1"), "working");
  await context.pool.tick();
  spendNoOutcomeFallback(context.store);
  context.status.set(herdrName("NBF-1"), "idle");
  await context.pool.tick();
  assert.deepEqual([context.entry("NBF-1").outcome?.kind, context.entry("NBF-1").workspace], ["no-outcome", "w2"], "parked mid-review");
  return context;
}

/**
 * A pool whose one run, NBF-1, ended with a draft pull request in a session herdr called `session-t-nbf-1`, then was approved.
 * @param given the options of this pool, each one a field below
 * @param given.transcript whether the session's transcript is written
 * @param given.gh the fake GitHub world the code host reads
 * @param given.reviewerPort the reviewer the pool uses
 * @param given.tracker the tracker the pool reads tickets from
 * @param given.now the clock the pool reads
 */
export async function approvedRun(given: ApprovedRunGiven = {}) {
  const { tickets = {}, transcript = true, gh, reviewerPort, tracker, now } = given;
  const context = setup({ max: 1, keys: ["NBF-1"], tickets: tickets, gh, reviewerPort, source: tracker, now });
  await context.pool.tick();
  finishFirstRun(context);
  if (transcript) writeTranscript(context);
  await context.pool.tick();
  approveNbf1(context);
  await context.pool.tick();
  return { ...context, tail: startTail(context), dir: ticketDirectory(context.settings, "NBF-1") };
}

function finishFirstRun(context: ReturnType<typeof setup>) {
  context.status.set(herdrName("NBF-1"), "idle");
  writeApprovedOutcome(context);
}

function startTail(context: ReturnType<typeof setup>) {
  const start = present(context.fakeHerdr.calls.find((arguments_) => arguments_.includes("start")), "the herdr call that starts the run");
  return start.slice(start.indexOf("--") + 1);
}

function writeApprovedOutcome(context: ReturnType<typeof setup>) {
  writeFileSync(join(ticketDirectory(context.settings, "NBF-1"), "outcome.json"), JSON.stringify({ kind: "draft-pr", prs: [approvedPr] }));
}

function writeTranscript(context: ReturnType<typeof setup>) {
  mkdirSync(join(context.root, "transcripts", "-Users-me-work"), { recursive: true });
  writeFileSync(join(context.root, "transcripts", "-Users-me-work", "session-t-nbf-1.jsonl"), "{}\n");
}

function approveNbf1(context: ReturnType<typeof setup>) {
  context.status.delete(herdrName("NBF-1"));
  context.store.set(approve(context.store.get(), "NBF-1", 200));
  const { calls } = context.fakeHerdr;
  calls.length = 0;
}

/** The pull request read as ready to merge at its head (A11-179): approved there, with no required check red or running, as a watch of a green, approved one records it. */
const READY_HEAD = { head: "1a2b3c4d", approved: true, review: "approved", red: [], pending: [] } as const;
/** `queue` with NBF-1's pull request recorded as ready to merge, so that Publish may tick it. */
export const readRatherReady = (queue: Queue): Queue => recordPullHeads(queue, "NBF-1", { heads: { [approvedPr.url]: READY_HEAD } });

/** NBF-1 finished with a draft pull request, watched with `gh` and not approved: a draft is read for its footprint, and never woken. */
export async function draftRun(gh: World) {
  const context = await endedWithPulls(gh, {}, "draft-pr");
  assert.equal(runStatus(context.entry("NBF-1")), "awaiting-review");
  return context;
}

/** NBF-1 started on `tickets`, then ended on pull requests of `kind` (draft or ready), watched with `gh` and not approved. */
async function endedWithPulls(gh: World, tickets: Record<string, unknown>, kind: "draft-pr" | "ready-pr") {
  const context = setup({ max: 1, keys: ["NBF-1"], tickets: tickets, gh });
  await context.pool.tick();
  context.status.set(herdrName("NBF-1"), "idle");
  writeFileSync(join(ticketDirectory(context.settings, "NBF-1"), "outcome.json"), JSON.stringify({ kind, prs: [approvedPr] }));
  await context.pool.tick();
  context.status.delete(herdrName("NBF-1"));
  return context;
}

/**
 * NBF-1 finished with ready pull requests, on a machine that opens them ready, so no Approve comes and the board watches them.
 * @param gh the fake GitHub world the pull requests are read from
 */
export async function readyPrRun(gh: World) {
  const context = await endedWithPulls(gh, { drafts: false }, "ready-pr");
  assert.equal(runStatus(context.entry("NBF-1")), "awaiting-review");
  return context;
}

export const PUBLISH = { publish: { run: "Run the post-pr-to-slack skill on these pull requests, all in one go: {prs}. Then write {dir}/published.json",
  connectors: ["^mcp__plugin_slack_slack__slack_send_message$"] } };

/** NBF-1 Ready to merge on a machine that publishes, Publish pressed for it, and the publish run started. */
export async function publishing() {
  const context = await readyRun(ghFor({}), { tickets: PUBLISH });
  const { pool, store, settings } = context;
  const readyQueue = readRatherReady(store.get());
  store.set(pauseQueue(queuePublish(readyQueue, ["NBF-1"], { now: 300 })));
  context.fakeHerdr.calls.length = 0;
  await pool.tick();
  const publish = present(store.get().publish, "the publish run in the store");
  return { ...context, publish, name: herdrName(`publish-${publish.id}`), pdir: publishDirectory(settings, publish.id) };
}
/**
 * NBF-1 Ready to merge at 100, its review run ended, watched with `gh`.
 * The round ended `reviewed`; whether GitHub would merge is what a watch reads next (A11-179), so until then the run waits on a read of its pull requests.
 * @param gh the fake GitHub world the run's pull requests are read from
 * @param given the options the call is given, each named below
 * @param given.tickets the ticket settings written into the machine's settings file
 * @param given.reviewerPort the reviewer the pool uses, if one is given
 * @param given.now the clock the pool reads, which reads 100 by default
 */
export async function readyRun(gh: World, given: ReadyRunGiven = {}) {
  const { tickets = {}, reviewerPort, now = () => 100 } = given;
  await loadReviewerGate();
  const context = await approvedRun({ tickets, gh, reviewerPort, now });
  context.status.set(herdrName("NBF-1"), "idle");
  writeFileSync(join(context.dir, "outcome.json"), JSON.stringify({ kind: "reviewed" }));
  await context.pool.tick();
  context.status.delete(herdrName("NBF-1"));
  assert.deepEqual([context.entry("NBF-1").outcome?.kind, runStatus(context.entry("NBF-1")), context.entry("NBF-1").finishedAt], ["reviewed", "awaiting-review", now()]);
  return context;
}

/** NBF-1 Ready to merge with `port` as its reviewer and its pull requests read from `pulls`, after one feedback watch. */
export async function reviewedRun(port: ReviewerPort, pulls: Record<number, unknown>) {
  const context = await readyRun(ghFor(pulls), { tickets: REVIEWING, reviewerPort: port });
  await context.pool.watchFeedback();
  await roundStarted();
  return context;
}

/**
 * NBF-1 Ready to merge, and one watch after it has started its reviewer for h1: `pulls` is read from then on.
 * @param port the reviewer port the pool starts its reviewer through
 * @param pulls the pull requests described by number, read from then on
 */
export async function startedFor(port: ReviewerPort, pulls: Record<number, unknown>) {
  const context = await readyRun(ghFor(pulls), { tickets: REVIEWING, reviewerPort: port });
  await watchRound(context.pool);
  return context;
}
