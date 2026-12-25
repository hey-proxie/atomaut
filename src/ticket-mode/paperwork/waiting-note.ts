/**
 * A run parked on a wait is told what paperwork holds back its pull request (HEY-415): the board starts no reviewer for such a head, and the feedback watch, which gives the round that says so, reads finished runs only.
 * Each set of gaps is told once for each head, in the worker's terminal, while its session is idle. Its wait stands.
 */
import { readAgentsAsync } from "../../agents/herdr-agents.ts";
import { attempt } from "../../lib/attempt.ts";
import { levelLine, oneLine } from "../../lib/level-line.ts";
import type { PullFeedback } from "../../plugins/contracts/code-host.ts";
import { pullLabel } from "../board-view/pull-label.ts";
import { openPulls } from "../board-view/view-types-and-filters.ts";
import { isHeld } from "./holds.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import { log, messageOf, runPlace } from "../pool/pool-state.ts";
import { paperworkHoldOf, rememberReviewers } from "../pool-reviewers/reviewer-start-attempts.ts";
import { sendToAgentAsync } from "../pool-resume/pool-resume.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { Blocked } from "../reviewer-port/reviewer-memory-file.types.ts";
import { acceptanceRoundLine } from "../review-blocks/block.ts";
import { readTold, recordTold, setDigest, takeBackTold, type Told, type ToldSet, wasToldSet } from "./told.ts";

/** How long the board waits for herdr's listing of the agents, in ms. */
const HERDR_LIST_MS = 30_000;

/** A set of gaps the worker is still to be told. */
type Due = ToldSet & Readonly<{ blocked: Blocked }>;

/** The read of one waiting run's pull requests. `isStillWaiting` answers whether the run that was read still waits. */
export type WaitingRead = Readonly<{ context: PoolContext; entry: Entry; reads: ReadonlyMap<string, PullFeedback>; isStillWaiting: () => boolean }>;

/**
 * Tells the worker, with one prompt, of every gap set on the run's own open pull requests that it was not yet told, when its session is still idle.
 * @param read the pool, the run, and what this pass read of its pull requests
 */
export async function tellPaperworkHold(read: WaitingRead): Promise<void> {
  const due = await dueHolds(read);
  if (due.length === 0 || !(await isIdle(read)) || !read.isStillWaiting()) return;
  await tell(read, due);
}

async function dueHolds({ context, entry, reads }: WaitingRead): Promise<Due[]> {
  const told = toldOrSay(context);
  if (told === null) return [];
  const due: Due[] = [];
  for (const { url } of openPulls(entry)) {
    due.push(...(await dueAt({ context, told, url, head: await headOf(context, url, reads.get(url)) })));
  }
  return due;
}

/**
 * The head of an open pull request of the run's own: as this pass read it, or, for one the watch does not read, such as the pull request of a review round that the run did not open, asked of the host when a hold is recorded for it.
 * @param context the pool
 * @param url the pull request
 * @param read what this pass read of it, if it did
 */
async function headOf(context: PoolContext, url: string, read: PullFeedback | undefined): Promise<string | undefined> {
  if (read !== undefined) return openHead(read);
  if (!isHeldAtSomeHead(context, url) || (await context.codeHost.readPullState(url)) !== "OPEN") return undefined;
  return (await context.codeHost.readReviewState(url))?.head;
}

/**
 * Whether any head of the pull request is recorded as held for paperwork.
 * @param context the pool
 * @param url the pull request
 */
const isHeldAtSomeHead = (context: PoolContext, url: string): boolean => [...context.reviewerReposts].some(([key, repost]) => key.startsWith(`${url}@`) && isHeld(repost));

/**
 * The head of a pull request this pass read as open. A merged or closed one has no review left to hold back.
 * @param read what the host said of it, if it was asked and answered
 */
const openHead = (read: PullFeedback | undefined): string | undefined => (read?.state === "open" ? (read.head ?? undefined) : undefined);

/**
 * The record of the sets told, or null, said on the log, when it cannot be read: then nothing is told, so a broken file never causes a note on every read.
 * @param context the pool
 */
function toldOrSay(context: PoolContext): Told | null {
  const read = attempt(() => readTold(context.settings.stateDir));
  if (read.ok) return read.value;
  log(`the record of the paperwork told could not be read, so no waiting run is told of its paperwork: ${messageOf(read.error)}`);
  return null;
}

/**
 * The pull request's due set at `head`. A hold not yet told is checked again first, since its worker may have mended it since the last sweep.
 * @param at where to look
 * @param at.context the pool
 * @param at.told the sets told
 * @param at.url the pull request
 * @param at.head the head this pass read, if the host named one
 */
async function dueAt({ context, told, url, head }: Readonly<{ context: PoolContext; told: Told; url: string; head: string | undefined }>): Promise<Due[]> {
  if (head === undefined || untold({ context, told, url, head }).length === 0) return [];
  const state = await context.codeHost.readReviewState(url);
  if (state?.head !== head || await paperworkHoldOf(context, url, state) === null) return [];
  return untold({ context, told, url, head });
}

/**
 * The set of the hold recorded at `head`, unless there is none or it was told.
 * @param at where to look
 * @param at.context the pool
 * @param at.told the sets told
 * @param at.url the pull request
 * @param at.head the head
 */
function untold({ context, told, url, head }: Readonly<{ context: PoolContext; told: Told; url: string; head: string }>): Due[] {
  const blocked = context.reviewerReposts.get(`${url}@${head}`)?.blocked;
  if (blocked?.misses === undefined) return [];
  const due = { url, head, digest: setDigest(blocked.misses), blocked };
  return wasToldSet(told, due) ? [] : [due];
}

/**
 * Whether herdr says the run's session is idle now: the reads took a while, and a session that has gone to work is not typed into.
 * @param read the read of the run
 * @param read.context the pool
 * @param read.entry the run
 */
async function isIdle({ context, entry }: WaitingRead): Promise<boolean> {
  const agents = await readAgentsAsync({ run: (commandArguments) => context.herdrCall(commandArguments, HERDR_LIST_MS), ...context.session });
  const { name } = runPlace(context, entry);
  const status = agents?.find((agent) => agent.label === name)?.status;
  return status === "idle" || status === "done";
}

/**
 * Records the sets before sending, and takes them back if herdr refuses, so a refused note is sent on the next read.
 * @param read the read of the run
 * @param read.context the pool
 * @param read.entry the run
 * @param due the sets to tell
 */
async function tell({ context, entry }: WaitingRead, due: readonly Due[]): Promise<void> {
  if (!wroteRecord(context, () => recordTold(context.settings.stateDir, due))) return;
  const refusal = await sendToAgentAsync(context, runPlace(context, entry), noteOf(due));
  if (refusal === null) markAsked(context, due);
  else wroteRecord(context, () => takeBackTold(context.settings.stateDir, due));
  say({ entry, due, refusal });
}

/**
 * Says in the log who was told of which pull requests, or why not.
 * @param sent what was sent
 * @param sent.entry the run
 * @param sent.due the sets
 * @param sent.refusal herdr's refusal, or null
 */
function say({ entry, due, refusal }: Readonly<{ entry: Entry; due: readonly Due[]; refusal: string | null }>): void {
  const who = entry.batch ?? entry.ticket.key;
  const named = due.map(({ url }) => pullLabel(url)).join(", ");
  log(refusal === null ? levelLine(`${who} was told what paperwork holds back ${named}`, "info") : `${who} could not be told what paperwork holds back ${named}: ${refusal}`);
}

/**
 * Whether `write` of the record went through; a failure is logged.
 * @param context the pool
 * @param write adds to the record or takes back from it
 */
function wroteRecord(context: PoolContext, write: () => void): boolean {
  const written = attempt(write);
  if (!written.ok) log(`the record of the paperwork told could not be written under ${context.settings.stateDir}: ${messageOf(written.error)}`);
  return written.ok;
}

/**
 * The note, on one line, since a line break typed into a pane submits it early.
 * @param due the sets to tell
 */
function noteOf(due: readonly Due[]): string {
  const lists = due.map(({ url, blocked }) => acceptanceRoundLine(url, blocked)).join(" ");
  const url = due.length === 1 ? due[0].url : "<url>";
  return oneLine(`${lists} \`atomaut ticket:paperwork ${url}\` prints the lines to add as they are to stand. Your wait is kept: when it is added, write the same working outcome again and end your turn. Change the outcome only if what you wait for has changed.`);
}

/**
 * The hour a block may stand before it is an item counts from this note, and the finished run is not asked for the same head again.
 * @param context the pool
 * @param due the sets told
 */
function markAsked(context: PoolContext, due: readonly Due[]): void {
  for (const set of due) markOne(context, set);
  rememberReviewers(context);
}

/**
 * Sets when the worker was asked on the block of one head, if it still stands.
 * @param context the pool
 * @param set the set told
 * @param set.url the pull request
 * @param set.head the head whose block it is
 */
function markOne(context: PoolContext, { url, head }: ToldSet): void {
  const key = `${url}@${head}`;
  const repost = context.reviewerReposts.get(key);
  if (repost?.blocked?.misses !== undefined) context.reviewerReposts.set(key, { ...repost, blocked: { ...repost.blocked, asked: context.now() } });
}
