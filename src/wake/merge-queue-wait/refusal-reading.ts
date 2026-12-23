/**
 * How a tick's refusals are read: which are a seat waiting its turn, which are faults, and the limit each kind of wait is held to.
 */
import { BUSY_SEAT_REFUSAL, CAPACITY_REFUSAL, CAPACITY_WAIT_LIMIT_MS, MERGE_QUEUE_WAIT_PHRASE } from "../session-endings.ts";
import { START_BUDGET_DEFERRED } from "../pull-request-spawn-orders.ts";
import { BUSY_SEAT_DEFERRAL_MS } from "../exit-and-limits.ts";

/**
 * HOW LONG A ROW MAY WAIT FOR A PULL REQUEST IN THE MERGE QUEUE BEFORE IT IS "NOWHERE TO GO" AFTER ALL: AN HOUR. One wait was measured, not a
 * distribution: agent-org#545 was enqueued 20:39:43Z and merged 20:44:45Z on 2026-10-09, five minutes (read off the row's comments, #4524). An hour is
 * twelve times that, so a PR that is still queued after it is stuck and is a fault like any other, not a wait.
 */
export const MERGE_QUEUE_WAIT_LIMIT_MS = 60 * 60 * 1000;

/** `<causeKey>: <whatever routed it>; no spawn: #N waits for <PR>, which is in the merge queue: ...`, as {@link spawnClaimability} words it. No `;` inside the capture. */
const MERGE_QUEUE_WAIT_REFUSAL = new RegExp(String.raw`^(\S+): .*; no spawn: (#\d+ waits for [^;]*${MERGE_QUEUE_WAIT_PHRASE}[^;]*)$`);

/**
 * agent-org#1025: `<causeKey>: <whatever routed it>; deferred: this tick's agent starts have used their start budget (...)`. A WAIT, never a fault: the order was not
 * dropped and nothing was started for it, so the next tick offers it again. It has CAPACITY's half-hour limit, so a start that is slow on every tick for
 * thirty minutes is still reported as "nowhere to go". No `;` inside the capture.
 */
const START_BUDGET_REFUSAL = new RegExp(String.raw`^(\S+): .*; (${START_BUDGET_DEFERRED}[^;]*)$`);

/**
 * How many of a tick's refusals are start-budget deferrals ({@link START_BUDGET_REFUSAL}): the number the tick's log names.
 * @param refused the tick's refusal lines, each `<causeKey>: <reason>`.
 */
export function startBudgetDeferrals(refused: readonly string[]): number {
  return refused.filter((line) => START_BUDGET_REFUSAL.test(line)).length;
}

/**
 * What a tick says about its refusals, and whether any of them is a fault (#3029).
 *
 * A busy seat's order is `DEFERRED`, with its age, and is NOT counted: it is waiting its turn, which is what the queue is for. Past
 * {@link BUSY_SEAT_DEFERRAL_MS} it is a fault like the rest, because a seat `working` for hours IS "no session is taking this work". A READY ROW
 * WAITING FOR A FREE SEAT is the same, under {@link CAPACITY_WAIT_LIMIT_MS} (#3266). Every other
 * refusal is `UNDELIVERED` and counted, and only those make the tick exit ATTENTION.
 *
 * @param refused every `<causeKey>: <reason>` line the tick refused
 * @param ageOf each key's wait so far, in ms
 * @returns `summary` is null when nothing was a fault
 */
export function refusalReport(refused: string[], ageOf: (keys: string[]) => Map<string, number>): { deferred: string[]; undelivered: string[]; summary: string | null; } {
  const { busy, faults } = splitRefusals(refused);
  const ages = ageOf(busy.map((b) => b.key));
  const overdue = busy.filter((b) => isOverdue(b, ages));
  const waiting = busy.filter((b) => !isOverdue(b, ages));
  const undelivered = [...faults, ...overdue.map((b) => overdueLine(b, ages))];
  return {
    deferred: waiting.map((b) => waitingLine(b, ages)),
    undelivered,
    summary: undelivered.length === 0 ? null : nowhereToGoSummary(undelivered.length),
  };
}

type BusyRefusal = { key: string; reason: string; line: string; limitMs: number; limitFor: string; };

function isOverdue(b: BusyRefusal, ages: Map<string, number>): boolean {
  return (ages.get(b.key) ?? 0) > b.limitMs;
}

function overdueLine(b: BusyRefusal, ages: Map<string, number>): string {
  return `${b.line} (deferred ${minutesWaited(ages, b.key)} min, over the ${b.limitMs / 60_000}-minute limit for ${b.limitFor})`;
}

function waitingLine(b: BusyRefusal, ages: Map<string, number>): string {
  return `${b.key}: ${b.reason} (waiting ${minutesWaited(ages, b.key)} min; retried next tick)`;
}

function minutesWaited(ages: Map<string, number>, key: string): number {
  return Math.round((ages.get(key) ?? 0) / 60_000);
}

function nowhereToGoSummary(count: number): string {
  return `${count} order(s) had nowhere to go. A derived cause is NOT in the `
    + "ledger and an authored one is still in the queue, so both are retried on the next tick; if this "
    + "repeats, no session is taking this work.\n";
}

/**
 * Which of a tick's refusals are a seat WAITING ITS TURN and which are an order that has no way to arrive (#3029).
 *
 * ONE SUMMARY LINE FOR BOTH IS WHAT KEPT `N order(s) had nowhere to go` IN THE JOURNAL FOR 30 TICKS: `ceo` was `working` on a 24-minute turn
 * and held two queued orders, so 103 of the window's 188 refusals were that, and the 85 that were faults (a refused start, a handoff for a
 * reviewer whose PR had merged, a B4 offer with no taker) shared its line and could not be told from it.
 *
 * @param refused every `<causeKey>: <reason>` line the tick refused
 * A READY ROW WAITING FOR A FREE SEAT IS THE SAME KIND OF WAIT (#3266): every seat `working` or holding its one row, nobody idle to blame. It is
 * deferred under its own, shorter limit, which is why each entry carries `limitMs` and `limitFor` (the clause that names it when it is overdue).
 */
export function splitRefusals(refused: string[]): { busy: { key: string; reason: string; line: string; limitMs: number; limitFor: string; }[]; faults: string[]; } {
  const busy: BusyRefusal[] = [];
  const faults: string[] = [];
  for (const line of refused) {
    const entry = busyRefusalOf(line);
    if (entry === null) faults.push(line);
    else busy.push(entry);
  }
  return { busy, faults };
}

function busyRefusalOf(line: string): BusyRefusal | null {
  const seat = BUSY_SEAT_REFUSAL.exec(line);
  const capacity = CAPACITY_REFUSAL.exec(line);
  const queued = MERGE_QUEUE_WAIT_REFUSAL.exec(line);
  const startsSpent = START_BUDGET_REFUSAL.exec(line);
  if (seat) return { key: seat[1], reason: seat[2], line, limitMs: BUSY_SEAT_DEFERRAL_MS, limitFor: "a seat mid-turn" };
  if (capacity) return { key: capacity[1], reason: capacity[2], line, limitMs: CAPACITY_WAIT_LIMIT_MS, limitFor: "a free engineer seat" };
  if (queued) return { key: queued[1], reason: queued[2], line, limitMs: MERGE_QUEUE_WAIT_LIMIT_MS, limitFor: "a pull request in the merge queue" };
  if (startsSpent) return { key: startsSpent[1], reason: startsSpent[2], line, limitMs: CAPACITY_WAIT_LIMIT_MS, limitFor: "the start budget" };
  return null;
}
