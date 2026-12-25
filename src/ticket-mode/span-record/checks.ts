/**
 * THE REGISTRATION POINT of the span record (HEY-48): each check the board decides from spans, and what it records. A later check adds ONE entry here, and edits neither `pool-watch.ts` nor `doctor.ts`: the pass records
 * every entry (`note.ts`) and the doctor prints every entry (`install/doctor/doctor-spans.ts`).
 */
import type { RunFigures } from "../instance-health/health-figures.types.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import { NO_START_MS } from "../instance-health/no-start.ts";
import { noRunHolders } from "./no-run.ts";
import type { Holding, Span } from "./record.ts";
import { stallNow } from "./stalls.ts";

/** What a pass offers a detector: the queue as it left the pass, the time, and the run figures, read only when asked since they cost a walk of the queue. */
export type SpanInput = Readonly<{ queue: Queue; at: number; runs: () => RunFigures }>;

/** One check decided from spans. `row` names its doctor row. */
export type SpanCheck = Readonly<{
  check: string;
  row: string;
  file: string;
  limitMs: number;
  keepFromMs: number;
  openNow: (input: SpanInput) => Holding[];
  /** How a doctor row says what held, before when and for how long: `A11-262 had no run on the board (A11-262 (a person decides), holding back A11-263)`. */
  spanWords: (span: Pick<Span, "id" | "label">) => string;
}>;

/** A11-347's check: no "has no run on the board" note lasts longer than 30 minutes over 7 days. */
const NO_RUN_NOTE: SpanCheck = {
  check: "A11-347#1",
  row: "A11-347 check",
  file: "no-run-spans.json",
  limitMs: 30 * 60_000,
  keepFromMs: 0,
  openNow: noRunHolders,
  spanWords: ({ id, label }) => `${id} had no run on the board (${label})`,
};

/** A11-364's check (HEY-50): no stall in starting lasts longer than 10 minutes over 7 days. A stall under a minute is a pass's normal delay and is not kept. */
const NO_START_STALL: SpanCheck = {
  check: "A11-364#1",
  row: "A11-364 check",
  file: "stall-spans.json",
  limitMs: NO_START_MS,
  keepFromMs: 60_000,
  openNow: stallNow,
  spanWords: ({ label }) => `a stall in starting (${label})`,
};

/** Every check the board records and decides from spans. */
export const SPAN_CHECKS: readonly SpanCheck[] = [NO_RUN_NOTE, NO_START_STALL];
