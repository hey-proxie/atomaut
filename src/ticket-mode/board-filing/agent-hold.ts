// @ts-check
/**
 * The one hold on what an agent files (HEY-161): the board's own tickets (`sweep.ts`), a `write_tickets` request and a run's `writer-request.json` (`writer-requests.ts`) all ask {@link agentFilingHold}, so "the same caps as
 * filing" is the same code. PURE: it reads the ledger, the day's count of agent requests and whether the tracker is full, and writes nothing.
 *
 * A request counts as one ticket against the day's cap when it is queued, whatever number of tickets its run later files: that is the only count known before the run. The ledger holds the tickets filed (`perDay`); the requests are
 * counted from their own append-only log (`agent-requests.ts`), so a request a person dismisses before the filing pass still counts.
 */
import type { BoardSignal } from "../board-signals/store.ts";
import { filedToday, type FilingLedger } from "./ledger.ts";

/** Why an agent may not file now: the kind of hold, and its sentence. */
export type HoldReason = Readonly<{ why: "cap" | "tracker-full"; text: string }>;

/** What {@link agentFilingHold} reads: the ledger, how many agent requests were queued today, whether the tracker is full, the day's cap and the time (ms). */
export type HoldInput = Readonly<{ ledger: FilingLedger; requestedToday: number; trackerFull: boolean; dailyCap: number; now: number }>;

/**
 * Whether the board's signals say the tracker is near or at its issue limit (A11-535's `tracker-full`). PURE.
 * @param signals the board's signals
 */
export const isTrackerFull = (signals: readonly BoardSignal[]): boolean => signals.some(({ kind }) => kind === "tracker-full");

/**
 * Why an agent may not file now, or null when it may: the tracker is full, or the day's count (the tickets the ledger holds, plus the agent requests queued today, which `agent-requests.ts` logs) is at the daily cap. A cap of 0 holds everything. PURE.
 * @param input the ledger, the day's agent requests, the tracker's state, the cap and the time
 */
export function agentFilingHold(input: HoldInput): HoldReason | null {
  const { ledger, requestedToday, trackerFull, dailyCap, now } = input;
  if (trackerFull) return { why: "tracker-full", text: "held because the tracker is near or at its issue limit" };
  return filedToday(ledger, now) + requestedToday >= dailyCap ? { why: "cap", text: `held by the daily cap of ${dailyCap} agent-filed tickets` } : null;
}
