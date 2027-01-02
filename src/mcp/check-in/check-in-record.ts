// @ts-check
/** What `check_in` answers, worked out from its reads and not yet worded. PURE. */
import { pullLabel } from "../../ticket-mode/board-view/pull-label.ts";
import { isOpenPullRound } from "../../ticket-mode/board-view/pull-reviews/open-pull-rounds.ts";
import { runStatus } from "../../ticket-mode/board-view/pull-status-and-notes/status-and-holds.ts";
import { openPulls, type ViewEntry } from "../../ticket-mode/board-view/view-types-and-filters.ts";
import type { WaitingAsk } from "../../ticket-mode/jobserver/index.types.ts";
import { holderWords } from "../../ticket-mode/jobserver/resizing/elastic.ts";
import { isSlotFree } from "../../ticket-mode/queue/waits/slot-free-wait.ts";
import { runUnitName } from "../../ticket-mode/run-scope/scope.ts";
import { countsOf } from "../attention/lanes.ts";
import { freeSlotsOf, liveRuns, runKeyOf } from "../board/board-reads.ts";
import type { QueueRead } from "../board/board-reads.types.ts";
import { attentionItems } from "../needs-attention.ts";
import { HELD_BY_BOARD, queuedReason, WAITS_ITS_TURN } from "../tickets/queued-reason.ts";
import type { CheckInReads } from "./check-in-reads.types.ts";
import type { AskRow, Attention, CheckIn, QueuedRow, RunningRow, SlotIdleRow, TitledTicket, WaitingRoundRow } from "./check-in-record.types.ts";
import { heldFindingsOf } from "./held-findings.ts";
import { heldPullsOf } from "./held-pulls.ts";

/** How long a run that holds a slot does nothing before it is named, while another waits for one (HEY-447). */
const NAME_IDLE_AFTER_MS = 2 * 3_600_000;

/** How long such an ask waits before it is listed. */
const LIST_ASK_AFTER_MS = 600_000;

/** How long a round on an open pull request is queued before it is named (HEY-450). */
const NAME_ROUND_AFTER_MS = 5 * 60_000;

/**
 * The answer's record from `reads`, at `now`, for the window from `since`. PURE.
 * @param reads every source's answer
 * @param since the start of the window, in ms
 * @param now the current time, in ms
 */
export function checkInOf(reads: CheckInReads, since: number, now: number): CheckIn {
  const queue = reads.queue.value;
  return {
    since, attention: attentionOf(reads, now), changes: reads.changes.value?.changes ?? [], errors: reads.errors.value?.errors ?? [], sendBacks: reads.changes.value?.sendBacks ?? null, autoAnswers: reads.changes.value?.autoAnswers, paperworkHolds: reads.changes.value?.paperworkHolds, unqueued: reads.unqueued.value?.repositories ?? null, retro: reads.retro.value?.items ?? [],
    running: queue === null ? [] : liveRuns(queue).map((entry) => runningRow(entry, reads, now)),
    ...queuedOf(reads, now),
    slotIdle: queue === null ? [] : slotIdleRows(queue, reads, now),
    asks: askRows(reads),
    heldFindings: heldFindingsOf(reads.filings.value),
    heldPulls: heldPullsOf(reads.held.value, now),
  };
}

/**
 * The running runs that hold a slot and have done nothing for over {@link NAME_IDLE_AFTER_MS}, while a queued run has a place in the start order and no slot is free. A batch is named once, and a run whose last activity is unread not at all. PURE.
 * @param queue the queue read
 * @param reads every source's answer
 * @param now the current time, in ms
 */
function slotIdleRows(queue: QueueRead, reads: CheckInReads, now: number): SlotIdleRow[] {
  const next = firstInLine(queue);
  if (next === undefined || freeSlotsOf(queue, reads.health.value) > 0) return [];
  const rows = liveRuns(queue).filter((entry) => entry.phase === "running" && !isSlotFree(entry)).flatMap((entry) => {
    const { quietMs } = runningRow(entry, reads, now);
    return quietMs === null || quietMs <= NAME_IDLE_AFTER_MS ? [] : { run: runKeyOf(entry), row: { key: entry.ticket.key, quietMs, waiting: next.ticket.key } };
  });
  return new Map(rows.map(({ run, row }) => [run, row])).values().toArray();
}

/** The queued run of `queue` with the first place in the start order, or undefined. PURE. */
function firstInLine(queue: QueueRead): ViewEntry | undefined {
  const placed = queue.entries.filter((entry) => entry.phase === "queued" && entry.startPlace !== undefined);
  return placed.toSorted((one, other) => Number(one.startPlace?.place) - Number(other.startPlace?.place))[0];
}

/**
 * The waiting asks that cannot start and have waited {@link LIST_ASK_AFTER_MS}. PURE.
 * @param reads every source's answer
 */
function askRows(reads: CheckInReads): AskRow[] {
  const entries = reads.queue.value?.entries ?? [];
  return (reads.budget.value?.waiting ?? []).flatMap((ask) => (ask.cannotStart === undefined || ask.waitedMs < LIST_ASK_AFTER_MS ? [] : { key: askerKey(ask, entries), name: ask.name, why: ask.cannotStart }));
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
  const items = attentionItems({ asks: asks.value.asks, queue: queue.value, health: health.value, signals: signals.value?.signals, filings: filings.value ?? undefined }, now);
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
  const title = String((entry.ticket as TitledTicket).title ?? "");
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
  const isDeclares = working?.waiting === true || working?.waits !== undefined;
  return working === undefined || !isDeclares ? null : working.waitText ?? working.waitingOn ?? working.reason;
}

/**
 * The queued runs that cannot start and why, and the rounds on an open pull request that have waited over {@link NAME_ROUND_AFTER_MS}, the longest wait first. Such a round is in its own list only. A board-wide hold is said once, with how many
 * runs only it holds. Any other run that only waits its turn is in neither. PURE.
 * @param reads every source's answer
 * @param now the current time, in ms
 */
function queuedOf(reads: CheckInReads, now: number): Pick<CheckIn, "queued" | "holding" | "waitingRounds"> {
  const queue = reads.queue.value;
  if (queue === null) return { queued: [], holding: null, waitingRounds: [] };
  const why = reads.health.value?.figures?.runs.holding;
  const waitingRounds = waitingRoundRows(queue, reads, now);
  const named = new Set(waitingRounds.map(({ key }) => key));
  const rows = queuedRows(queue, reads).filter(({ key }) => !named.has(key));
  const held = rows.filter((row) => row.why === HELD_BY_BOARD).length;
  return { queued: rows.filter((row) => row.why !== HELD_BY_BOARD), holding: why && held > 0 ? { why, runs: held } : null, waitingRounds };
}

/** Each round of `queue` on an open pull request that has waited long at `now`, with what for, by `reads` (HEY-450). PURE. */
function waitingRoundRows(queue: QueueRead, reads: CheckInReads, now: number): WaitingRoundRow[] {
  const health = reads.health.value;
  const free = freeSlotsOf(queue, health);
  const rows = queue.entries.filter(isOpenPullRound).flatMap((entry) => {
    const waitedMs = entry.queuedAt === undefined ? 0 : now - entry.queuedAt;
    if (waitedMs <= NAME_ROUND_AFTER_MS) return [];
    const reason = queuedReason(entry, { queue, health, free });
    const why = reason === HELD_BY_BOARD ? health?.figures?.runs.holding ?? reason : reason;
    return { key: entry.ticket.key, pulls: openPulls(entry).map(({ url }) => pullLabel(url)), waitedMs, why };
  });
  return rows.toSorted((one, other) => other.waitedMs - one.waitedMs);
}

/**
 * Each queued run of `queue` that something holds, with why. PURE.
 * @param queue the queue read
 * @param reads every source's answer
 */
function queuedRows(queue: QueueRead, reads: CheckInReads): QueuedRow[] {
  const health = reads.health.value;
  const free = freeSlotsOf(queue, health);
  const holding = health?.figures?.runs.holding;
  const hasNoPlace = ({ startPlace }: ViewEntry): boolean => startPlace === undefined || Boolean(holding);
  const queued = queue.entries.filter((entry) => entry.phase === "queued" && hasNoPlace(entry));
  const rows = queued.map((entry) => ({ key: entry.ticket.key, why: queuedReason(entry, { queue, health, free }) }));
  return rows.filter(({ why }) => !WAITS_ITS_TURN.includes(why));
}
