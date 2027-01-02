// @ts-check
/**
 * module: the pull requests the board holds now, what each waits for, and the record of it (HEY-679). The hold sweep calls {@link tellHeld}, which writes `held-pulls.json` and then the comments, without holding the sweep.
 */
import { attempt, attemptAsync } from "../../lib/attempt.ts";
import { withoutKeys } from "../../lib/values/without-keys.ts";
import type { QueueHead } from "../board-view/queue-head.types.ts";
import { openPulls } from "../board-view/view-types-and-filters.ts";
import type { Holds } from "../merge-holds/decide.types.ts";
import { recordedHolds } from "../merge-holds/store.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { log, messageOf } from "../pool/pool-state.ts";
import { joinRunning } from "../pool-settle/pool-reads.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { queuedRoundCause } from "../queue/rounds/queue-round-pulls.ts";
import { SAID_ONCE, startReadHold } from "../queue/waits/start-reads.ts";
import { removalHold } from "../queue-mends/held-removals.ts";
import { releasedAt } from "../queue-mends/releases.ts";
import { startPlaces } from "../start-order/start-place.ts";
import type { Held, HeldOnBoard, HeldPull, HeldRecord, OwedOf, WaitFacts } from "./index.types.ts";
import { endedNoticeOf, noticeOf, postNotices } from "./notice.ts";
import { reviewSeen } from "./review-look.ts";
import { roundOwed } from "./round-owed.ts";
import { catchUp, fallBehind, readHeld, writeHeld } from "./store.ts";
import { causeWords, waitsFor } from "./waits-for.ts";

const POSTING = new WeakMap<object, Promise<void>>();

/** The states of a pull request no hold is said of any more. */
const GONE = new Set(["merged", "closed"]);

/**
 * Record what each pull request the board of `context` holds waits for, and write the comments that are due. Nothing here is waited for by the caller, and a failure is said on the log.
 * @param context the board's pool context
 */
export function tellHeld(context: PoolContext): void {
  if (didRecordHeld(context)) void say(context);
}

/** Write the record of `context`, mark whether it now tells what is held, and answer whether it holds anything: not when it cannot be worked out or written, which is said. */
function didRecordHeld(context: PoolContext): boolean {
  const recorded = attempt(() => recordHeld(context));
  const isCurrent = recorded.ok && recorded.value !== null;
  (isCurrent ? catchUp : fallBehind)(context.settings.stateDir);
  if (recorded.ok) return recorded.value === true;
  log(`the record of what held pull requests wait for could not be written: ${messageOf(recorded.error)}`);
  return false;
}

async function say(context: PoolContext): Promise<void> {
  const said = await attemptAsync(() => joinRunning(POSTING, context, () => postNotices(context)));
  if (!said.ok) log(`the comments on held pull requests could not be written: ${messageOf(said.error)}`);
}

/** Write the record of `context` as the holds are now, and answer whether it holds anything, or null when the holds cannot be read. */
function recordHeld(context: PoolContext): boolean | null {
  const holds = recordedHolds(context.settings.stateDir);
  if (holds === null) return null;
  const before = readHeld(context.settings.stateDir);
  const after = heldAfter(before, heldNow(context, holds), context.now());
  sayUnknown(before, after);
  if (JSON.stringify(after) !== JSON.stringify(before)) writeHeld(context.settings.stateDir, after);
  return Object.keys(after).length > 0;
}

const UNKNOWN = "the board cannot say what this waits for";

function sayUnknown(before: HeldRecord, after: HeldRecord): void {
  for (const [url, { key, waits }] of Object.entries(after)) {
    if (waits === UNKNOWN && before[url]?.waits !== UNKNOWN) log(`error: ${key}: ${url} is held, and ${UNKNOWN}`);
  }
}

/**
 * The record after a pass that found `held`: what is held keeps since when and what was posted, and what is held no longer says its hold ended, if its start was ever said. PURE.
 * @param before the record as it was
 * @param held the pull requests held now
 * @param now the time of the pass
 */
export function heldAfter(before: HeldRecord, held: readonly Held[], now: number): HeldRecord {
  const current = Object.fromEntries(held.map(({ url, key, since, waits }) => {
    const { endedAt, ...kept }: Partial<HeldPull> = before[url] ?? {};
    const from = (endedAt === undefined ? kept.since : undefined) ?? since ?? now;
    const unsettled = waits.unsettled === true ? { unsettledAt: kept.unsettledAt ?? now } : {};
    return [url, { ...withoutKeys(kept, "unsettledAt"), ...unsettled, key, since: from, waits: `${waits.line}${waits.detail ?? ""}`, notice: noticeOf(from, waits) }];
  }));
  const ended = Object.entries(before).filter(([url, kept]) => current[url] === undefined && kept.posted !== undefined)
    .map(([url, kept]) => [url, kept.endedAt === undefined ? { ...kept, endedAt: now, notice: endedNoticeOf(now) } : kept]);
  return { ...current, ...Object.fromEntries(ended) };
}

/** The pull requests held on `context`, by the record of `holds` and by the merge queue's three removals. */
function heldNow(context: PoolContext, holds: Holds): Held[] {
  const queue = context.store.get();
  const places = startPlaces(queue, context.now());
  const urls = new Map([...removedThrice(context.settings.stateDir, queue), ...Object.entries(holds).map(([url, { key }]) => [url, key] as const)]);
  return urls.entries().flatMap(([url, key]) => {
    const entry = queue.entries.find((each) => each.ticket.key === key);
    if (GONE.has(entry?.pullStates?.[url] ?? "")) return [];
    const facts = factsOf(context, { queue, entry, url, hold: holds[url], place: places.get(key)?.place });
    return [{ url, key, since: holds[url]?.since, waits: waitsFor(facts) }];
  }).toArray();
}

/** The open pull requests of `queue` held after the merge queue's removals, by the record in `stateDirectory`, each with its ticket's key. */
function removedThrice(stateDirectory: string, queue: Queue): (readonly [string, string])[] {
  return queue.entries.flatMap((entry) => openPulls(entry).filter(({ url }) => standingHold(stateDirectory, entry, url) !== undefined).map(({ url }) => [url, entry.ticket.key] as const));
}

/** The record of the hold after removals on `url` of the run `entry` that the owner has not released, by the record in `stateDirectory`, or undefined. */
function standingHold(stateDirectory: string, entry: Entry, url: string): QueueHead | undefined {
  const record = removalHold(entry.queueHeads?.[url]);
  return record === undefined || releasedAt(stateDirectory, url, record.head) !== undefined ? undefined : record;
}

function factsOf(context: PoolContext, { queue, entry, url, hold, place }: HeldOnBoard): WaitFacts {
  const head = entry?.pullHeads?.[url];
  const cause = entry === undefined || entry.review === undefined ? "its ticket" : causeWords(queuedRoundCause(queue, entry.ticket.key).cause, head);
  const unread = entry === undefined ? null : startReadHold(entry, { now: context.now(), wording: SAID_ONCE });
  const removed = entry === undefined ? undefined : standingHold(context.settings.stateDir, entry, url);
  const owed = owedOf(context, { entry, url, hold, head: hold?.review?.head ?? head?.head });
  return { hold, entry, head, cause, place, isPaused: queue.paused, unread, removed, owed };
}

/** The round the pull request of `pull` is owed on `context`, when changes are requested on it. A hold of a review no run answers says so. */
function owedOf(context: PoolContext, pull: OwedOf): WaitFacts["owed"] {
  const { entry, url, hold, head } = pull;
  const by = hold?.review?.by;
  const isAsked = entry?.pullHeads?.[url]?.review === "changes-requested" || (by !== undefined && by !== null);
  if (!isAsked) return undefined;
  if (entry === undefined) return { state: "none", why: "no run of the board answers its review" };
  const seen = reviewSeen(context, url, head);
  const isAnswered = context.reviewerResumed.has(`${url}@${head}`) || (seen !== undefined && seen.at <= (entry.finishedAt ?? 0));
  return roundOwed({ entry, url, hold, isAnswered });
}
