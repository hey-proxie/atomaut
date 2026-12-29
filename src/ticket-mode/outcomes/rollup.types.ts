import type { OutcomeReview, OutcomeRound, PriceRow } from "./index.types.ts";

/** The window the rollups read: runs whose record ends at or after `from` and before `to`, in ms. */
export type OutcomeWindow = Readonly<{ from: number; to: number }>;

/**
 * Dollars at the configured prices, and whether they are a floor: some tokens behind them are unpriced or unread, so the dollars are a minimum and never a figure that looks whole.
 */
export type Dollars = Readonly<{ usd: number; floor: boolean }>;

/**
 * A rate, the runs that make it (`runs`) and the runs it is out of (`of`); `value` is null when `of` is empty. Every rate says its runs, so a figure links to the runs behind it.
 */
export type Rate = Readonly<{ value: number | null; runs: readonly string[]; of: readonly string[] }>;

/** One group's figures. `runs` are every run of the group, by run id (`<ticket>@<first start>`). */
export type OutcomeGroup = Readonly<{
  key: string;
  runs: readonly string[];
  cost: Dollars;
  /** The reviewer's share of `cost`. */
  reviewerCost: Dollars;
  roundsPerPr: Readonly<{ value: number | null; rounds: number; prs: number; runs: readonly string[] }>;
  firstPass: Rate;
  needsYou: Rate;
}>;

/** One run as the rollups read it, for the runs a figure links to. */
export type OutcomeRunView = Readonly<{
  run: string; ticket: string; at: number; model: string; effort: string; repos: readonly string[]; labels: readonly string[]; prs: readonly string[];
  rounds: number; needsYou: number; final: string; cost: Dollars; reviewerCost: Dollars; firstPass: boolean | null;
}>;

/** What `/api/outcomes` answers. */
export type OutcomesView = Readonly<{
  window: OutcomeWindow;
  /** What every dollar figure is priced at. */
  pricedAt: string;
  byModel: readonly OutcomeGroup[];
  byRepo: readonly OutcomeGroup[];
  byLabel: readonly OutcomeGroup[];
  runs: readonly OutcomeRunView[];
}>;

/** A round or review that may name why its tokens could not be read, or that they are a lower bound. */
export type UnreadMark = Readonly<{ unread?: string; lowerBound?: true }>;

/** The prices a rollup is priced at, and what its dollars are priced at, as text. */
export type RollupPricing = { prices: readonly PriceRow[]; pricedAt: string };

/** The keys of the groups a run is in. */
export type RunKeys = (run: OutcomeRunView) => readonly string[];

/** Whether a run is one a rate counts. */
export type RunTest = (run: OutcomeRunView) => boolean;

/** A run as the rollup tests build it: its ticket, model, labels, pull requests and its rounds and reviews. */
export type Run = Readonly<{ ticket: string; model: string; effort: string; labels: readonly string[]; prs: readonly string[]; rounds: readonly OutcomeRound[]; reviews?: readonly OutcomeReview[] }>;

/** The error an answer of the outcomes route carries when it fails. */
export type ErrorAnswer = { error: string };
