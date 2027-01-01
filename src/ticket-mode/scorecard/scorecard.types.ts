import type { MergedPullFollows } from "../../plugins/contracts/code-host-merged-pulls.types.ts";
import type { OutcomeRecord, OutcomeReview } from "../outcomes/index.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { ScorecardReads, Sources, Window } from "../retro-figures/figures.types.ts";
import type { RetroEvent } from "../retro-figures/record.types.ts";

/** What a figure's value counts in. */
export type Unit = "tickets per day" | "share" | "usd per ticket" | "rounds per ticket" | "ms" | "minutes per ticket" | "tickets" | "count";

/** How many tickets or records a figure does not cover, and why. */
export type LeftOut = Readonly<{ why: string; count: number }>;

/** One figure over one period: `value` is null when it cannot be known, and `unknown` then says why. `atLeast` marks a floor. */
export type Measure = Readonly<{ value: number | null; numerator: number | null; denominator: number | null; leftOut: readonly LeftOut[]; unknown?: string; atLeast?: true; estimate?: string }>;

/** A figure of the period, the tickets counted in its numerator, and the same figure of the period before: null when that is not covered. */
export type ScorecardFigure = Measure & Readonly<{ name: string; unit: Unit; tickets: readonly string[]; before: Measure | null }>;

/** The figures of one repository. A ticket with work in two counts whole in each, so they do not add up to the total. */
export type RepositoryScorecard = Readonly<{ repository: string; figures: readonly ScorecardFigure[] }>;

/** The scorecard of a period (HEY-636), version 1. `coverage` says from when each source holds records, ISO, or null when it was not read or holds none. */
export type Scorecard = Readonly<{ v: 1; figures: readonly ScorecardFigure[]; repositories: readonly RepositoryScorecard[]; coverage: Readonly<Record<string, string | null>> }>;

/** What the scorecard is worked out from: `retro`'s own sources, the board's queue and the price table, each null when it was not read. */
export type ScorecardSources = Sources & ScorecardReads;

/** What a round or a review spent, at the time it ended. */
export type Spend = Readonly<{ at: number; dollars: number; isFloor: boolean; isPriced: boolean }>;

/** Where a ticket stands: done at its last merge, not done, not knowable since a pull request's state is not known, or nothing to build. */
export type Standing = Readonly<{ kind: "success" | "unknown" | "nothing"; at: number }> | Readonly<{ kind: "unfinished" }>;

/** A wait on another agent: from `from` to `to`, null for one whose end is not on record (`to` is then when it was last seen). */
export type Blocked = Readonly<{ from: number | null; to: number }>;

/** A card that asked a person for something; `fingerprint` is null for one that names no item of the escalation list. */
export type Card = Readonly<{ at: number; fingerprint: string | null }>;

/** A wait for a reply, `to` null for one with no end on record. */
export type Reply = Readonly<{ from: number; to: number | null }>;

/** One merged pull request of a ticket and when it merged. */
export type TicketMerge = Readonly<{ url: string; at: number }>;

/** What one merged pull request, at `url` and merged `at`, says it follows. */
export type FollowUp = TicketMerge & MergedPullFollows;

/** What merged pull requests say they follow: null when the code host says it of none, and `isWhole` when it says it of every one. */
export type FollowUps = Readonly<{ list: readonly FollowUp[] | null; isWhole: boolean }>;

/** A merge of a ticket, `url`, charged for the later pull request `by`. */
export type Charged = Readonly<{ ticket: string; url: string; by: string }>;

/** Whether what a pull request says it follows names this merge of a ticket. */
export type IsNaming = (followUp: FollowUp, merge: TicketMerge & Readonly<{ ticket: string }>) => boolean;

/** All the scorecard reads of one ticket, across its runs, retries and pull requests. */
export type TicketFacts = Readonly<{
  ticket: string; repositories: readonly string[]; standing: Standing; reviews: readonly OutcomeReview[]; spends: readonly Spend[];
  /** When it was queued or retried again after one of its merges. */
  reopenedAt: readonly number[]; merged: readonly TicketMerge[]; blocked: readonly Blocked[];
  /** When the record or the outcome log first saw it. */
  firstAt: number;
  /** When a person acted on it. */
  acts: readonly number[];
  cards: readonly Card[]; replies: readonly Reply[];
}>;

/** What every figure of one period is worked out from. */
export type Period = Readonly<{
  window: Window; tickets: readonly TicketFacts[]; followUps: FollowUps;
  /** From when the record holds what people did; Infinity when it holds none. */
  personFrom: number;
}>;

/** One figure: its name and unit, the sources it cannot be known without, the ones that must reach back over a period for it to be whole, and how it is worked out. */
export type FigureDefinition = Readonly<{
  name: string; unit: Unit; needs: readonly string[]; covers: readonly string[];
  /** Set on a figure that would read high where merges are missing: it is unknown when neither the record nor the code host holds every merge of the period. */
  needsEveryMerge?: true;
  /** How far before a period its figure looks: a record that does not reach that far makes it a floor. */
  lookbackMs?: number;
  measure: (period: Period) => Measured;
}>;

/** A figure as worked out, with the tickets behind its numerator. */
export type Measured = Measure & Readonly<{ tickets?: readonly string[] }>;

/** A figure of a period that begins at `since`. */
export type FromSince = Readonly<{ since: number; measure: Measure }>;

/** The merges of one ticket's pull requests by address: when each merged, and when the board had seen it. */
export type Merges = ReadonlyMap<string, Readonly<{ at: number; seen: number }>>;

/** What the sources hold of one ticket. */
export type Found = Readonly<{ events: readonly RetroEvent[]; records: readonly OutcomeRecord[]; entry: Entry | undefined }>;

/** {@link Found} with the ticket's pull requests and their merges. */
export type Own = Found & Readonly<{ merges: Merges; pulls: readonly string[] }>;

/** The periods figures are worked out for, the sources, and from when each holds records. */
export type Ground = Readonly<{ sources: ScorecardSources; followUps: FollowUps; window: Window; before: Window; coverage: Readonly<Record<string, number | null>> }>;

/** What one figure counts of one ticket. */
export type PerTicket = (ticket: TicketFacts) => number;
