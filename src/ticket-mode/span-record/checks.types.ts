import type { RunFigures } from "../instance-health/health-figures.types.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { Holding, Span } from "./record.types.ts";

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
