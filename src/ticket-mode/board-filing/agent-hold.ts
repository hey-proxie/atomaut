// @ts-check
/**
 * The one hold on what an agent files (HEY-161): the board's own tickets (`sweep.ts`), a `write_tickets` request and a run's `writer-request.json` (`writer-requests.ts`) all ask {@link agentFilingHold}, so "the same caps as
 * filing" is the same code. PURE: it reads the ledger, the writer runs and whether the tracker is full, and writes nothing.
 *
 * A request counts as one ticket against the day's cap when it is queued, whatever number of tickets its run later files: that is the only count known before the run. The ledger holds the day's count (`perDay`), but only the
 * board's filing pass writes it, so a request queued since the last pass is counted from the writer runs: an agent run queued today (UTC) that the ledger does not hold yet as `writer:<id>`.
 */
import type { WriterRun } from "../queue/queue-entries-and-outcomes.ts";
import type { BoardSignal } from "../board-signals/store.ts";
import { filedToday, type FilingLedger, utcDay, WINDOW_MS, withFiled, WRITER_RUN_PREFIX } from "./ledger.ts";

/** Why an agent may not file now: the kind of hold, and its sentence. */
export type HoldReason = Readonly<{ why: "cap" | "tracker-full"; text: string }>;

/** What {@link agentFilingHold} reads: the ledger, the writer runs, whether the tracker is full, the day's cap and the time (ms). */
export type HoldInput = Readonly<{ ledger: FilingLedger; writers: readonly WriterRun[]; trackerFull: boolean; dailyCap: number; now: number }>;

/**
 * Whether the board's signals say the tracker is near or at its issue limit (A11-535's `tracker-full`). PURE.
 * @param signals the board's signals
 */
export const isTrackerFull = (signals: readonly BoardSignal[]): boolean => signals.some(({ kind }) => kind === "tracker-full");

/**
 * The agent writer runs queued in the last seven days that the ledger does not hold yet as `writer:<id>`: the ones the next pass records. PURE.
 * @param ledger the filing ledger
 * @param writers the board's writer runs
 * @param now the time (ms)
 */
export const unrecordedAgentRuns = (ledger: FilingLedger, writers: readonly WriterRun[], now: number): readonly WriterRun[] =>
  writers.filter((run) => run.agent !== undefined && now - run.queuedAt < WINDOW_MS && ledger.filed[`${WRITER_RUN_PREFIX}${run.id}`] === undefined);

/**
 * `ledger` with each agent writer run it does not hold yet recorded as `writer:<id>`, counted against the day it was queued on, so the day's count stays right after a person dismisses a finished request. PURE.
 * @param ledger the filing ledger
 * @param writers the board's writer runs
 * @param now the time (ms)
 */
export const withAgentRuns = (ledger: FilingLedger, writers: readonly WriterRun[], now: number): FilingLedger =>
  unrecordedAgentRuns(ledger, writers, now).reduce((each, run) => withFiled(each, `${WRITER_RUN_PREFIX}${run.id}`, { key: run.id, now: run.queuedAt, counted: true }), ledger);

/**
 * Why an agent may not file now, or null when it may: the tracker is full, or the day's count (the ledger's, plus the agent runs queued today that it does not hold yet) is at the daily cap. A cap of 0 holds everything. PURE.
 * @param input the ledger, the writer runs, the tracker's state, the cap and the time
 */
export function agentFilingHold(input: HoldInput): HoldReason | null {
  const { ledger, writers, trackerFull, dailyCap, now } = input;
  if (trackerFull) return { why: "tracker-full", text: "held because the tracker is near or at its issue limit" };
  const today = utcDay(now);
  const unrecorded = unrecordedAgentRuns(ledger, writers, now).filter((run) => utcDay(run.queuedAt) === today).length;
  return filedToday(ledger, now) + unrecorded >= dailyCap ? { why: "cap", text: `held by the daily cap of ${dailyCap} agent-filed tickets` } : null;
}
