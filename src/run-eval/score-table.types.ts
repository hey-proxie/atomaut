import type { Label } from "../review/review-eval.types.ts";
import type { KeySetting } from "./key.types.ts";
import type { LocalReviews } from "./local-review.types.ts";
import type { EvalEntry } from "./set.types.ts";
import type { Stopped } from "./store.types.ts";

/**
 * What one ticket scored. `null` is unknown (the step failed or could not run), which the totals never count as a pass. `localReviews` is the pre-PR reviews its worker ran (A11-440),
 * absent from a run stored before they were kept.
 */
export type Scores = Readonly<{ tests: boolean | null; verdict: Label | null; similarity: number | null; outside: readonly string[]; tokens: number | null; wallMs: number; localReviews?: LocalReviews }>;

export type TicketResult = Readonly<{ entry: EvalEntry; scores: Scores; notes: readonly string[]; dir: string }>;

/** What the table and the report are made from: the model, the effort, the set, the key, and where a run stopped, if it did. */
export type ReportFields = { model: string; effort: string; set: string; key?: KeySetting | null; stopped?: Stopped | null };
