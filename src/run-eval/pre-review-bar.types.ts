import type { StoredRun } from "./store.types.ts";
import type { TicketResult } from "./score-table.types.ts";

/** What a feedback round costs: the median tokens of the outcome log's rounds after a run's first, and how many rounds that median is of. */
export type RoundCost = Readonly<{ tokens: number; rounds: number }>;

/** What the bar found. `reviewerTokens` is null when any pre-PR review's tokens are unknown. */
export type Bar = Readonly<{
  tickets: number; convincedOff: number; convincedOn: number; better: boolean;
  roundsSaved: number; savedTokens: number; reviews: number; reviewed: number; reviewerTokens: number | null; affordable: boolean; met: boolean;
}>;

/** A ticket both runs have: its result with the key off and with it on. */
export type Pair = Readonly<{ off: TicketResult; on: TicketResult }>;

/** The verdict a ticket was scored with, as its result records it. */
export type Verdict = TicketResult["scores"]["verdict"];

/** The bar as the command prints it: its text, and whether the bar was met. */
export type BarText = { text: string; met: boolean };

/** What the bar's lines are made from: both runs, what a feedback round costs and the bar the two found. */
export type BarLinesRequest = { off: StoredRun; on: StoredRun; round: RoundCost; bar: Bar };
