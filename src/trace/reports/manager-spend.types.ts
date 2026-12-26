import type { TraceEvent } from "../store.ts";

/** A wake event as the cutover-seam row will write it: `servedBy` is ABSENT on one stored before it, and absent says nothing, so it is neither `seat` nor `run`. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- an old wake line may hold servedBy as null, which says nothing like a seat or a run, and the negative control writes that form, so null stays in the type beside an absent key
export type Wake = TraceEvent & { servedBy?: "run" | "seat" | null };

/** One session's spend and wakes on the day. */
export type SpendRow = {
  session: string;
  turns: number; unpriced: number; usd: number; usdAtClientRate: number;
  wakes: number; wrote: number; noOp: number; escalated: number;
  /** a wake whose outcome is `null` or ABSENT: not told, which is not `no-op` */
  outcomeUnknown: number;
  servedByRun: number;
  /** wakes with no `servedBy` at all: not counted as `run`, and not as seat either */
  lackingServedBy: number;
};

/** One wake cause of the day: its wakes, the ones a run served, and its share of the day's wakes. A null `cause` is a wake the trace holds with no cause. */
export type CauseRow = { cause: string | null; wakes: number; servedByRun: number; share: number };

/** The day's manager spend: its rows, its total, its causes, the target band and the baseline. */
export type ManagerSpendReading = {
  day: string; from: number; to: number; sessions: string[];
  rows: SpendRow[]; total: SpendRow;
  /** the day's wakes by `cause`, largest first; their `wakes` add up to `total.wakes` */
  causes: CauseRow[];
  band: { low: number; high: number }; baseline: number;
};

/** A fixture event: a store event with extra fields, since `servedBy` is not on `TraceEvent` until the cutover-seam row. */
export type Fixture = TraceEvent & Record<string, unknown>;

/** The start and the end of a UTC day, in milliseconds. */
export type DaySpan = { from: number; to: number };

/** The day and the sessions a reading is made for. */
export type ReadingOptions = { day: string; sessions?: string[]; };

/** The events of the day and the sessions a per-session table is made of. */
export type SpendRowsInput = { inDay: TraceEvent[]; sessions: string[] };

/** The wakes and the ones a run served, for one cause. */
export type CauseTally = { wakes: number; servedByRun: number };

/** The events of the day and the day's total, which the causes' shares are of. */
export type CausesInput = { inDay: TraceEvent[]; total: SpendRow };
