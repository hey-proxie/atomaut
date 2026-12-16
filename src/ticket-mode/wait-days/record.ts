/**
 * The day record of queued waits (HEY-33): for each UTC day the board ran a pass, the waits it saw that day. PURE.
 *
 * `Entry.waitSince` holds only the wait a queued run is in now, so once a wait ends nothing else says it happened. `file.ts` keeps this record in `wait-days.json`, and `agent-org doctor` reads the week from it.
 */
import { LONG_WAIT_MS, waitTarget, type WaitTarget } from "../board-view/long-waits.ts";
import { claimOf, isLive, pathsOverlap, type Claim } from "../board-view/overlap-hold.ts";
import { parsePull } from "../board-view/pull-url.ts";
import { pullsOf } from "../board-view/view-types-and-filters.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";

const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;

/** How many days of the record are kept, as `RUNS_KEPT_DAYS` keeps the CI ledger's run ids. */
export const DAYS_KEPT = 35;

/**
 * One wait: the run `key` queued on the ticket `on`, from `since` (its `waitSince`) until `seen`, the last pass that saw it, to the minute. `pull` is the holder's pull request whose files hold the run, and `merged` whether
 * the board read that one as merged while the run still waited.
 */
export type RecordedWait = Readonly<{ key: string; on: string; kind: WaitTarget["kind"]; since: number; seen: number; pull?: string; merged: boolean }>;

/** The waits of one day, by `<key>><on>`. A day with a pass and no wait holds none, and is still a day the record covers. */
export type WaitDay = Readonly<{ waits: Readonly<Record<string, RecordedWait>> }>;

/** The record: the day it began to be kept, and each day the board ran a pass. */
export type WaitDays = Readonly<{ since: string; days: Readonly<Record<string, WaitDay>> }>;

/** The UTC day of the time `at`, as `2026-12-23`. PURE. */
export const dayOf = (at: number): string => new Date(at).toISOString().slice(0, 10);

/** A record begun at `now`, holding nothing. PURE. */
export const emptyWaitDays = (now: number): WaitDays => ({ since: dayOf(now), days: {} });

/** How long a wait had lasted when it was last seen: from its `since` until it was `seen`. PURE. */
export const waitLength = ({ since, seen }: RecordedWait): number => Math.max(0, seen - since);

/** Whether `wait` is the one the After-merge check looks for: more than two hours, on the files of a merged pull request. PURE. */
export const isBreach = (wait: RecordedWait): boolean => wait.merged && waitLength(wait) > LONG_WAIT_MS;

/**
 * The `record` with the `waits` held at `at` ({@link heldWaits}) folded into that day, and the days more than {@link DAYS_KEPT} days old dropped. Returns `record` itself when the day is already there and holds every one of them as
 * it stands, so that a pass which finds nothing new writes nothing. PURE.
 */
export function recordDay(record: WaitDays, waits: readonly RecordedWait[], at: number): WaitDays {
  const day = dayOf(at);
  const held = record.days[day];
  const changed = changedWaits(held?.waits ?? {}, waits);
  if (held !== undefined && changed.length === 0) return record;
  const oldest = dayOf(at - DAYS_KEPT * DAY_MS);
  const days = { ...record.days, [day]: { waits: { ...held?.waits, ...Object.fromEntries(changed) } } };
  return { since: record.since, days: Object.fromEntries(Object.entries(days).filter(([date]) => date >= oldest)) };
}

/** The `record` with each wait that the `queue` still holds at `at` on one of the `merged` pull requests marked so, in that day. `record` itself when none is new. PURE. */
export function markMerged(record: WaitDays, { queue, at }: Readonly<{ queue: Queue; at: number }>, merged: ReadonlySet<string>): WaitDays {
  const day = dayOf(at);
  const held = record.days[day]?.waits ?? {};
  const known = heldWaits(queue, at).filter(({ pull }) => pull !== undefined && merged.has(pull));
  const changed = changedWaits(held, known.map((wait) => ({ ...wait, merged: true })));
  return changed.length === 0 ? record : { ...record, days: { ...record.days, [day]: { waits: { ...held, ...Object.fromEntries(changed) } } } };
}

/** The entries of `now` that differ from what the day `held` holds, each as the day is to hold it. PURE. */
function changedWaits(held: WaitDay["waits"], now: readonly RecordedWait[]): [string, RecordedWait][] {
  return now.flatMap((wait): [string, RecordedWait][] => {
    const id = `${wait.key}>${wait.on}`;
    const before = held[id];
    const next = dayEntry(before, wait);
    return next === before ? [] : [[id, next]];
  });
}

/**
 * What the day holds of a run's wait on one ticket, once `wait` is seen where `before` was held: the same wait goes on, keeping the pull request it was named with and, once read merged, that it was; another one, begun since,
 * takes its place only when it is worse, so that a short wait never hides a long one of the same day. `before` itself when nothing changes. PURE.
 */
function dayEntry(before: RecordedWait | undefined, wait: RecordedWait): RecordedWait {
  if (before === undefined) return wait;
  if (before.since !== wait.since) return isWorse(wait, before) ? wait : before;
  const pull = before.merged ? before.pull : (wait.pull ?? before.pull);
  const next = { ...wait, ...(pull === undefined ? {} : { pull }), merged: before.merged || wait.merged };
  return next.seen === before.seen && next.merged === before.merged && next.pull === before.pull ? before : next;
}

/** Whether `wait` says more against the week than `other`: a breach over a wait that is none, then the longer. PURE. */
const isWorse = (wait: RecordedWait, other: RecordedWait): boolean =>
  (isBreach(wait) === isBreach(other) ? waitLength(wait) > waitLength(other) : isBreach(wait));

/** What is known besides the queue: the `record` as kept so far, and the pull requests the code host has `confirmed` merged. */
export type Known = Readonly<{ record?: WaitDays | null; confirmed?: ReadonlySet<string> }>;

/**
 * Each queued run's wait as the `queue` holds it at `at`, seen then, to the minute, with what else is `known`. A wait whose start the board has not recorded is left out, as `longWaits` leaves it. PURE.
 */
export function heldWaits(queue: Queue, at: number, known: Known = {}): RecordedWait[] {
  const seen = Math.floor(at / MINUTE_MS) * MINUTE_MS;
  return queue.entries.flatMap((entry): RecordedWait[] => {
    const since = entry.waitSince;
    const target = since === undefined ? null : waitTarget(entry, queue.entries);
    if (target === null || since?.on !== target.key) return [];
    const wait = { key: entry.ticket.key, on: target.key, kind: target.kind, since: since.since, seen };
    const filesHolder = target.kind === "files" ? queue.entries.find(({ ticket }) => ticket.key === target.key) : undefined;
    const held = filesHolder === undefined ? null : holdingPull(entry, filesHolder, { confirmed: known.confirmed, before: namedBefore(known.record, wait) });
    return [{ ...wait, ...(held === null ? {} : { pull: held.url }), merged: held?.merged ?? false }];
  });
}

/** The pull request the `record` named for the same wait (of `key` on `on`, begun `since`), on the latest day that did. A finished run's merged pull request loses its recorded files, so it can be named only from before. PURE. */
function namedBefore(record: WaitDays | null | undefined, { key, on, since }: Readonly<{ key: string; on: string; since: number }>): string | undefined {
  const latestFirst = Object.keys(record?.days ?? {}).sort().reverse();
  const same = latestFirst.map((day) => record?.days[day].waits[`${key}>${on}`]).find((wait) => wait?.since === since && wait.pull !== undefined);
  return same?.pull;
}

/**
 * The pull request of `holder` whose files hold the `waiting` run: one not merged before a merged one. It is read as merged only when none that changes a claimed file is left unmerged and the holder is not at work, since a run
 * at work holds the files it is changing whatever has merged. `confirmed` are those the host has said merged, and `before` the one this wait was named with when no recorded files name one now. PURE.
 */
function holdingPull(waiting: Entry, holder: Entry, { confirmed, before }: Readonly<{ confirmed?: ReadonlySet<string>; before?: string }>): Readonly<{ url: string; merged: boolean }> | null {
  const claim = claimOf(waiting);
  const isNotClosed = (url: string): boolean => holder.pullStates?.[url] !== "closed";
  const sharing = pullsOf(holder).filter(({ url, repo }) => changesClaimed(claim, repo ?? parsePull(url)?.repo ?? "", holder.pullFiles?.[url] ?? [])).map(({ url }) => url);
  const named = (sharing.length > 0 || before === undefined ? sharing : [before]).filter(isNotClosed);
  const unmerged = named.find((url) => holder.pullStates?.[url] !== "merged" && !confirmed?.has(url));
  const url = unmerged ?? named[0];
  return url === undefined ? null : { url, merged: unmerged === undefined && !isLive(holder) };
}

/** Whether one of `files`, of a pull request in the repository `repo`, is one the `claim` names, or any is in a repository it claims whole. PURE. */
const changesClaimed = (claim: Claim, repo: string, files: readonly string[]): boolean =>
  files.some((file) => claim.repoWide === repo || claim.paths.some((path) => pathsOverlap(path, `${repo}:${file}`)));
