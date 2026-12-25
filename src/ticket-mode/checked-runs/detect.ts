// @ts-check
/**
 * The decisions on the runs that ended `checked` (HEY-273): which runs of the queue are looked at, and the `needs-you` items the board writes for those whose tickets stay open. PURE.
 */
import type { BoardSignal } from "../board-signals/store.types.ts";
import { type Entry, type Outcome, type Queue, SETTLED } from "../queue/queue-entries-and-outcomes.ts";
import { shortReason } from "../queue/run-log.ts";

/** How the `target` of each of these items begins: what tells them from the other `needs-you` items, and the tracker upkeep's own signal. */
const CHECKED_RUN_TARGET = "checked-run:";

/** The `target` of the one item that lists the runs that did not say whether their tickets are finished. */
const EARLIER_TARGET = `${CHECKED_RUN_TARGET}earlier`;

/** A finished run whose worker wrote `checked`. */
export type CheckedRun = Entry & Readonly<{ outcome: Extract<Outcome, { kind: "checked" }> }>;

/** What is left of a ticket that stays open, and who acts on it. */
export type Left = Readonly<{ left: string; who: string }>;

/** Whether a signal is one of these items, by its `target`. */
export const isCheckedRunSignal = ({ target }: BoardSignal): boolean => target?.startsWith(CHECKED_RUN_TARGET) === true;

/** The runs of `queue` that ended `checked` and whose ticket neither the tracker, as last read, nor the board has closed: oldest first. */
export function checkedRuns(queue: Queue): CheckedRun[] {
  return queue.entries.filter(isOpenCheckedRun).sort((one, other) => (one.finishedAt ?? 0) - (other.finishedAt ?? 0));
}

/** Whether `entry` is a finished `checked` run whose ticket is not known to be closed. One the board handed back (HEY-301) is left out: `needs_attention` lists it already. */
const isOpenCheckedRun = (entry: Entry): entry is CheckedRun =>
  entry.phase === "finished" && entry.outcome?.kind === "checked" && entry.handedBack === undefined && entry.closedByBoard !== true && !SETTLED.has(entry.trackerState ?? "");

/** The item of the run `run`, whose ticket stays open with `left`, which `who` acts on. */
export function itemOf(run: CheckedRun, { left, who }: Left): BoardSignal {
  const { key } = run.ticket;
  return {
    kind: "needs-you", key, target: `${CHECKED_RUN_TARGET}${key}`, since: run.finishedAt ?? null,
    reason: `${key} ended as checked and is still open. Left: ${left}. Who acts: ${who}`,
    act: `${restartCalls(key)} starts what is left; ${closeCall(key)} closes it, once nothing is`,
  };
}

/** The calls that start `key`'s ticket again: `queue` alone starts no finished run, so the run is dismissed first. */
const restartCalls = (key: string): string => `dismiss(key: "${key}", confirm: true), refused while a pull request is open, then queue(keys: ["${key}"])`;

/** The call that closes `key`'s ticket, as the managing session makes it. */
const closeCall = (key: string): string => `set_state(key: "${key}", state: "Done", reason: "<why it is finished>", confirm: true)`;

/** The one item that lists `runs`, which did not say whether their tickets are finished, each with its recorded reason; none for no run. */
export function earlierItem(runs: readonly CheckedRun[]): BoardSignal[] {
  if (runs.length === 0) return [];
  const lines = runs.map(({ ticket, outcome }) => `${ticket.key}: ${shortReason(outcome.reason) ?? "no reason given"}`);
  return [{
    kind: "needs-you", key: null, target: EARLIER_TARGET, since: runs[0]?.finishedAt ?? null,
    reason: `runs ended as checked without saying whether their tickets are finished, and these tickets are still open (${runs.length}): ${lines.join(" | ")}`,
    act: `for each: ${closeCall("<KEY>")} if it is finished, else ${restartCalls("<KEY>")} to start what is left`,
  }];
}
