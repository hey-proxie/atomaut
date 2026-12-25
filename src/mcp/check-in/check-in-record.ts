// @ts-check
/** What `check_in` answers, worked out from its reads and not yet worded. PURE. */
import { runStatus } from "../../ticket-mode/board-view/pull-status-and-notes.ts";
import type { ViewEntry } from "../../ticket-mode/board-view/view-types-and-filters.ts";
import type { RunChange } from "../../ticket-mode/board-routes/run-changes-route.ts";
import type { UnqueuedRepository } from "../../plugins/contracts/code-host-unqueued.ts";
import type { RepeatedError } from "../../ticket-mode/failure-alerts/errors.ts";
import { holderWords } from "../../ticket-mode/jobserver/elastic.ts";
import type { WaitingAsk } from "../../ticket-mode/jobserver/index.types.ts";
import { runUnitName } from "../../ticket-mode/run-scope/scope.ts";
import { type AttentionLane, countsOf } from "../attention/lanes.ts";
import { liveRuns, type QueueRead } from "../board-reads.ts";
import type { PaperworkHold } from "../../ticket-mode/paperwork/held-now.ts";
import type { SendBackCounts } from "../../ticket-mode/paperwork/send-backs.ts";
import { attentionItems, type LanedItem } from "../needs-attention.ts";
import { HELD_BY_BOARD, queuedReason, WAITS_ITS_TURN } from "../queued-reason.ts";
import type { CheckInReads } from "./check-in-reads.ts";

/** A starting or running run: how long ago it last did something (null when that is unread) and what it waits for (null for nothing). */
export type RunningRow = Readonly<{ key: string; title: string; status: string; quietMs: number | null; waitsFor: string | null }>;

/** A queued run that cannot start, and why. */
export type QueuedRow = Readonly<{ key: string; why: string }>;

/** A command's ask that the runs now live hold off (HEY-395): the ticket or batch of its run, else who holds it, the command's `name`, and why. */
export type AskRow = Readonly<{ key: string; name: string; why: string }>;

/** How long such an ask waits before it is listed. */
const LIST_ASK_AFTER_MS = 600_000;

/** The lanes, their items and counts; null when the queue or the session asks could not be read. */
export type Attention = Readonly<{ items: readonly LanedItem[]; counts: Readonly<Record<AttentionLane, number>> }>;

/** The whole answer. `holding` is why the board holds every queued run on purpose, with how many it holds, or null. */
export type CheckIn = Readonly<{
  since: number; attention: Attention | null; changes: readonly RunChange[]; running: readonly RunningRow[]; queued: readonly QueuedRow[];
  asks: readonly AskRow[];
  holding: Readonly<{ why: string; runs: number }> | null; errors: readonly RepeatedError[];
  /** The send-backs by kind and the heads held back, null when the board cannot give them. */
  sendBacks: SendBackCounts | null;
  /** The pull requests held for paperwork now, null when their record cannot be read, absent when the board does not say. */
  paperworkHolds?: readonly PaperworkHold[] | null;
  /** The approved pull requests that are neither armed nor queued, by repository, null when the board could not list them. */
  unqueued: readonly UnqueuedRepository[] | null;
}>;

/**
 * The answer's record from `reads`, at `now`, for the window from `since`. PURE.
 * @param reads every source's answer
 * @param since the start of the window, in ms
 * @param now the current time, in ms
 */
export function checkInOf(reads: CheckInReads, since: number, now: number): CheckIn {
  const queue = reads.queue.value;
  return {
    since, attention: attentionOf(reads, now), changes: reads.changes.value?.changes ?? [], errors: reads.errors.value?.errors ?? [], sendBacks: reads.changes.value?.sendBacks ?? null, paperworkHolds: reads.changes.value?.paperworkHolds, unqueued: reads.unqueued.value?.repositories ?? null,
    running: queue === null ? [] : liveRuns(queue).map((entry) => runningRow(entry, reads, now)),
    ...queuedOf(reads),
    asks: askRows(reads),
  };
}

/**
 * The waiting asks that cannot start and have waited {@link LIST_ASK_AFTER_MS}. PURE.
 * @param reads every source's answer
 */
function askRows(reads: CheckInReads): AskRow[] {
  const entries = reads.queue.value?.entries ?? [];
  return (reads.budget.value?.waiting ?? []).flatMap((ask) => (ask.cannotStart === undefined || ask.waitedMs < LIST_ASK_AFTER_MS ? [] : [{ key: askerKey(ask, entries), name: ask.name, why: ask.cannotStart }]));
}

/** The ticket or batch of `entries` whose run made `ask`, else who holds it. PURE. */
function askerKey(ask: WaitingAsk, entries: readonly ViewEntry[]): string {
  const keys = entries.map((entry) => entry.batch ?? entry.ticket.key);
  return keys.find((key) => runUnitName(key) === ask.unit) ?? holderWords(ask);
}

/**
 * The lanes, as `needs_attention` works them out, or null when the queue or the asks are unread. PURE.
 * @param reads every source's answer
 * @param now the current time, in ms
 */
function attentionOf(reads: CheckInReads, now: number): Attention | null {
  const { queue, asks, health, signals, filings } = reads;
  if (queue.value === null || asks.value === null) return null;
  const items = attentionItems({ asks: asks.value.asks, queue: queue.value, health: health.value, signals: signals.value?.signals ?? null, filings: filings.value }, now);
  return { items, counts: countsOf(items) };
}

/**
 * The row of a starting or running run. PURE.
 * @param entry the run
 * @param reads every source's answer
 * @param now the current time, in ms
 */
function runningRow(entry: ViewEntry, reads: CheckInReads, now: number): RunningRow {
  const key = entry.ticket.key;
  const last = reads.changes.value?.latest[key];
  const title = String((entry.ticket as Readonly<{ title?: string }>).title ?? "");
  const status = runStatus(entry, reads.queue.value?.entries ?? [entry]);
  return { key, title, status, quietMs: last === undefined ? null : Math.max(0, now - last.at), waitsFor: waitsFor(entry) };
}

/** What the starting or running run `entry` waits for, in the board's words: a login, its allowance, a dialog, a session, or what its worker declared. PURE. */
function waitsFor(entry: ViewEntry): string | null {
  if (entry.loginHeld !== undefined) return "the host's Claude login";
  if (entry.allowance !== undefined) return `its Claude allowance, back ${new Date(entry.allowance.until).toISOString().slice(0, 16)}Z`;
  if (entry.waiting === true) return `a person, at a dialog${entry.prompt === undefined ? "" : `: ${entry.prompt}`}`;
  return entry.sessionWait ?? declaredWait(entry);
}

/** What the worker said it waits on, from the run's `working` note, or null when it works. PURE. */
function declaredWait({ working }: ViewEntry): string | null {
  const declares = working?.waiting === true || working?.waits !== undefined;
  return working === undefined || !declares ? null : working.waitText ?? working.waitingOn ?? working.reason;
}

/**
 * The queued runs that cannot start and why; a board-wide hold is said once, with how many runs only it holds. A run that only waits its turn is neither. PURE.
 * @param reads every source's answer
 */
function queuedOf(reads: CheckInReads): Pick<CheckIn, "queued" | "holding"> {
  const queue = reads.queue.value;
  if (queue === null) return { queued: [], holding: null };
  const rows = queuedRows(queue, reads);
  const why = reads.health.value?.figures?.runs.holding;
  const held = rows.filter((row) => row.why === HELD_BY_BOARD).length;
  return { queued: rows.filter((row) => row.why !== HELD_BY_BOARD), holding: why && held > 0 ? { why, runs: held } : null };
}

/**
 * Each queued run of `queue` that something holds, with why. PURE.
 * @param queue the queue read
 * @param reads every source's answer
 */
function queuedRows(queue: QueueRead, reads: CheckInReads): QueuedRow[] {
  const health = reads.health.value;
  const free = health?.figures?.runs.freeSlots ?? Math.max(0, queue.max - liveRuns(queue).length);
  const holding = health?.figures?.runs.holding;
  const hasNoPlace = ({ startPlace }: ViewEntry): boolean => startPlace === undefined || Boolean(holding);
  const queued = queue.entries.filter((entry) => entry.phase === "queued" && hasNoPlace(entry));
  const rows = queued.map((entry) => ({ key: entry.ticket.key, why: queuedReason(entry, { queue, health, free }) }));
  return rows.filter(({ why }) => !WAITS_ITS_TURN.includes(why));
}
