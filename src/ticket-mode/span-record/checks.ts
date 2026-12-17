/**
 * THE REGISTRATION POINT of the span record (HEY-48): each check the board decides from spans, and what it records. A later check adds ONE entry here, and edits neither `pool-watch.ts` nor `doctor.ts`: the pass records
 * every entry (`note.ts`) and the doctor prints every entry (`install/doctor-spans.ts`).
 */
import type { RunFigures } from "../health-figures.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import { noRunHolders } from "./no-run.ts";
import type { Holding, Span } from "./record.ts";

/** What a pass offers a detector: the queue as it left the pass, the time, and the run figures, read only when asked since they cost a walk of the queue. */
export type SpanInput = Readonly<{ queue: Queue; at: number; runs: () => RunFigures }>;

/** One check decided from spans. `row` names its doctor row, and `what` says what a span is, for the record row. */
export type SpanCheck = Readonly<{
  check: string;
  row: string;
  file: string;
  limitMs: number;
  keepFromMs: number;
  what: string;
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
  what: 'a ticket the board says "has no run on the board" of',
  openNow: noRunHolders,
  spanWords: ({ id, label }) => `${id} had no run on the board (${label})`,
};

/** Every check the board records and decides from spans. */
export const SPAN_CHECKS: readonly SpanCheck[] = [NO_RUN_NOTE];
