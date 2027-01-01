// @ts-check
import { DEFAULT_KEYWORDS } from "../../plugins/contracts/tracker-records.ts";
import type { Keywords } from "../../plugins/contracts/tracker-records.types.ts";
import { pullLabel } from "../board-view/pull-label.ts";
import { partOfStepOf } from "../board-view/steps/plan-steps/declaration.ts";
import { isDeclarationUnread } from "../board-view/waits/declaration-wait.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf, update } from "../pool/pool-state.ts";
import { DECLARATION_OVERDUE_MS, mergedSince, overdueStart, recordDeclarationUnread } from "../queue/merge/queue-declaration-unread.ts";
import { declarationsDue, declare, mergedPullSet, mergedPullUrls, recordDeclared, runPullUrls } from "../queue/merge/queue-declarations.ts";
import type { ReadDeclaration } from "../queue/merge/queue-declarations.types.ts";
import { finishedByOutcome } from "../queue/merge/queue-part-finished.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { readAnswered, readMissed } from "../repeated-reads/board-reads.ts";
import { declarationOf } from "../ticket-source/ticket-references.ts";
import { descriptionReadOf } from "./merged-description.ts";
import type { DescriptionRead } from "./merged-description.types.ts";
import type { BodyReads, BodyRequest, MergedBody, MergedDeclared, RefusedRun } from "./pool-pull-declarations.types.ts";

/**
 * Read the bodies of the merged pull requests of each finished run whose bodies are not yet read, and record what they declare, once per run. Run on every sweep after the pull requests' states are
 * read and before anything acts on a merge, so the same sweep acts on what the pull request said. A body the code host cannot read is asked again on the next sweep, and a run whose outcome has `partial` is not acted
 * on until then. A refusal and a null answer alike say nothing to a person until the read is overdue ({@link recordOverdueDeclarations}), whose record then gives the last refusal; the log has each refusal.
 * A code host that cannot read a merged pull request at all records `none`, so the outcome stands.
 * The merged pull request's own body decides whether its ticket is complete, since the outcome's `partial` can be wrong.
 * @param context the pool's context: its code host, its source and its store
 */
export async function readPullDeclarations(context: PoolContext): Promise<void> {
  const keywords = context.source.keywords ?? DEFAULT_KEYWORDS;
  const due = declarationsDue(context.store.get());
  for (const entry of due) {
    await recordDeclarationOf(context, entry, keywords);
  }
  recordOverdueAfterReads(context);
}

/** Records on `context` each merge still unread after this refresh's reads and overdue, and notes every unread one, so the next refresh may find it overdue before it reads. */
function recordOverdueAfterReads(context: PoolContext): void {
  const queue = context.store.get();
  const unrecorded = queue.entries.filter(isUnrecorded);
  for (const entry of unrecorded) {
    noteUnread(context, queue, entry);
    recordIfOverdue(context, queue, entry);
  }
}

/** For each pool's store, the merges whose declaration this process has already found unread. */
const SEEN_UNREAD = new WeakMap<object, Set<string>>();

/**
 * Record as unread each merged run whose declaration is still unread {@link DECLARATION_OVERDUE_MS} after its merge, or after the board recorded that merge when that is later. It reads nothing from the network, so it is run before anything that can hang.
 * A merge this process has not found unread before is left to this refresh's read, so one recorded late, or before a restart, is not told of before it is tried ({@link readPullDeclarations} records it after that read).
 * @param context the pool's context: its clock and its store
 */
export function recordOverdueDeclarations(context: PoolContext): void {
  const queue = context.store.get();
  const unrecorded = queue.entries.filter(isUnrecorded);
  for (const entry of unrecorded) {
    if (noteUnread(context, queue, entry)) recordIfOverdue(context, queue, entry);
  }
}

/** Records `entry`, a run of `queue`, on `context` as unread when its merge is overdue. */
function recordIfOverdue(context: PoolContext, queue: Queue, entry: Entry): void {
  const now = context.now();
  const since = overdueStart(queue, entry) ?? now;
  if (now - since < DECLARATION_OVERDUE_MS) return;
  const why = LAST_REFUSALS.get(context.store)?.get(mergeOf(queue, entry)) ?? overdueWhy(entry);
  update(context, (current) => recordDeclarationUnread(current, entry.ticket.key, { why, now }));
}

/** For each pool's store, why the code host last refused to read each run's merged body. */
const LAST_REFUSALS = new WeakMap<object, Map<string, string>>();

/** Whether the declaration of `entry` is unread and the board has no record of that yet. PURE. */
const isUnrecorded = (entry: Entry): boolean => isDeclarationUnread(entry) && entry.declarationUnread === undefined;

/** Notes that the declaration of `entry`, a run of `queue`, is unread for its merge, and answers whether `context` had noted it before. */
function noteUnread(context: PoolContext, queue: Queue, entry: Entry): boolean {
  const seen = SEEN_UNREAD.get(context.store) ?? new Set<string>();
  SEEN_UNREAD.set(context.store, seen);
  const merge = mergeOf(queue, entry);
  const before = seen.has(merge);
  seen.add(merge);
  return before;
}

/** The one merge of `entry`, a run of `queue`, that what is remembered of its read belongs to. PURE. */
const mergeOf = (queue: Queue, entry: Entry): string => `${entry.ticket.key} ${mergedSince(queue, entry)}`;

/** Why the overdue read of `entry` has not happened: a linked pull request still open holds it back ({@link declarationsDue}), or the code host has given no body. PURE. */
function overdueWhy(entry: Entry): string {
  const open = runPullUrls(entry).filter((url) => entry.pullStates?.[url] === "open");
  if (open.length > 0) return `${open.map(pullLabel).join(", ")}, which the tracker links to the ticket, is still open and holds the read back`;
  return `the code host has not given the merged body in ${DECLARATION_OVERDUE_MS / 60_000} minutes`;
}

async function recordDeclarationOf(context: PoolContext, entry: Entry, keywords: Keywords): Promise<void> {
  const { codeHost, store } = context;
  const key = entry.ticket.key;
  const onRefusal = refusalKeeper(context, entry);
  const readDescription = descriptionReadOf(codeHost);
  const read = readDescription === null ? [] : await readBodies(entry, { context, readDescription, onRefusal });
  if (read === null) return;
  const bodies = declare(read.map(({ url, body }): ReadDeclaration => ({ url, declaration: declarationOf(body, key, keywords), partOf: partOfStepOf(body) ?? undefined })), runPullUrls(entry).length, mergedPullSet(entry));
  recordFinished(context, entry, { bodies, closing: keywords.closing });
  const overruled = store.get().entries.find((queueEntry) => queueEntry.ticket.key === key)?.partialOverruled;
  if (overruled !== undefined) log(`${key}: ${overruled.urls.map(pullLabel).join(", ")} said ${overruled.pull}, but its outcome said ${overruled.outcome === null ? "nothing remains" : `Partial: ${overruled.outcome}`}; the board followed the pull request`);
}

/** What keeps, on `context`, why this read of `entry` is refused. Only this read's reason stands: an earlier one may no longer be why. */
function refusalKeeper(context: PoolContext, entry: Entry): BodyReads["onRefusal"] {
  const run = { key: entry.ticket.key, merge: mergeOf(context.store.get(), entry) };
  LAST_REFUSALS.get(context.store)?.delete(run.merge);
  return (why) => noteRefusal(context, run, why);
}

/** Keeps `why` the read of a run, named by its `key` and `merge`, was refused, on `context`, for its overdue record, and brings a record already made up to it. */
function noteRefusal(context: PoolContext, { key, merge }: RefusedRun, why: string): void {
  const refusals = LAST_REFUSALS.get(context.store) ?? new Map<string, string>();
  LAST_REFUSALS.set(context.store, refusals.set(merge, why));
  const isRecorded = context.store.get().entries.some((entry) => entry.ticket.key === key && entry.declarationUnread !== undefined);
  if (isRecorded) update(context, (queue) => recordDeclarationUnread(queue, key, { why, now: context.now() }));
}

/** Records on `context` what the merged `bodies` of the run `entry` declare, with the step its outcome says finished, and says so. `closing` is the keyword the card names a close with. */
function recordFinished(context: PoolContext, entry: Entry, { bodies, closing }: MergedDeclared): void {
  const key = entry.ticket.key;
  const { declared, words } = finishedByOutcome(bodies, entry);
  update(context, (queue) => recordDeclared(queue, key, { declared, closing, isFromOutcome: words !== null }));
  if (words !== null) log(`${key}: its merged pull requests are a part of a step, and its outcome says "${words}", so the board records the step finished`);
}

/**
 * The body of each merged pull request of `entry`, or null when any could not be read, which is asked again on the next sweep.
 * @param entry the finished run whose merged pull requests are read
 * @param reads how a body is read
 */
async function readBodies(entry: Entry, reads: BodyReads): Promise<MergedBody[] | null> {
  const read: MergedBody[] = [];
  for (const url of mergedPullUrls(entry)) {
    if (!(await readBodyInto(read, { entry, url, reads }))) return null;
  }
  return read;
}

/**
 * Reads the body of one merged pull request into `read`, and answers whether it could be read.
 * @param read the bodies read so far, which this body is added to
 * @param request the merged pull request to read, with its run and how its body is read
 */
async function readBodyInto(read: MergedBody[], request: BodyRequest): Promise<boolean> {
  const body = await readBody(request);
  if (body !== null) {
    readAnswered(request.reads.context, `declared ${request.url}`);
    read.push(body);
  }
  return body !== null;
}

async function readBody({ entry, url, reads }: BodyRequest): Promise<MergedBody | null> {
  try {
    return await freshBodyOf(url, reads);
  } catch (error) {
    sayRefused({ entry, url, reads }, error);
    return null;
  }
}

/** Tells the rule of repeated reads that the read of `url` for `entry` was refused with `error`, and tells `reads` its first line. */
function sayRefused({ entry, url, reads }: BodyRequest, error: unknown): void {
  const [why] = messageOf(error).split("\n", 1);
  readMissed(reads.context, { key: `declared ${url}`, service: "github", words: `${entry.ticket.key}: what ${url} declared could not be read, and is asked again at the next refresh: ${why}`, undone: "what merged pull requests declared is not recorded" });
  reads.onRefusal(why);
}

/** The body of `url` as `readDescription` reads it, fresh from the code host of `context`: a worker can correct it after the merge, and the code host remembers a merged pull request (HEY-530). */
async function freshBodyOf(url: string, { context, readDescription }: BodyReads): Promise<MergedBody | null> {
  context.codeHost.refreshPull?.(url);
  return bodyOf(url, readDescription);
}

async function bodyOf(url: string, readDescription: DescriptionRead): Promise<MergedBody | null> {
  const found = await readDescription(url);
  if (found === null) return null;
  return { url, body: found.body };
}
