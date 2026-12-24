// @ts-check

import { costAt, type PriceRow } from "./prices.ts";
import type { ModelTokens } from "./round-tokens.ts";
import type { OutcomeRecord } from "./outcome-record.ts";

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

/** The group of a run with no label, or no repository. */
export const NONE = "(none)";

const plus = (a: Dollars, b: Dollars): Dollars => ({ usd: a.usd + b.usd, floor: a.floor || b.floor });

const NO_DOLLARS: Dollars = { usd: 0, floor: false };

/**
 * `dollars`, made a floor when one of the rounds or reviews behind them could not be read. PURE.
 * @param dollars the dollars priced so far
 * @param spends the rounds or reviews behind them
 */
const flooredByUnread = (dollars: Dollars, spends: readonly Readonly<{ unread?: string }>[]): Dollars =>
  ({ ...dollars, floor: dollars.floor || spends.some(({ unread }) => unread !== undefined) });

const ids = (runs: readonly OutcomeRunView[]): string[] => runs.map(({ run }) => run);

/**
 * The rollups of `records`, each run's latest, over `window`, at `prices`, labelled with what they are priced at. PURE.
 * @param records each run's latest record
 * @param window the window the runs must end in
 * @param pricing the prices the turns are priced at, and what the dollars are priced at
 * @param pricing.prices the configured prices
 * @param pricing.pricedAt what the dollars are priced at, as text
 */
export function rollupOf(records: readonly OutcomeRecord[], window: OutcomeWindow, pricing: { prices: readonly PriceRow[]; pricedAt: string }): OutcomesView {
  const { prices, pricedAt } = pricing;
  const runs = records.filter(({ at }) => at >= window.from && at < window.to).map((record) => runViewOf(record, prices));
  return {
    window, pricedAt,
    byModel: groupsBy(runs, ({ model, effort }) => [`${model}/${effort}`]),
    byRepo: groupsBy(runs, ({ repos }) => repos),
    byLabel: groupsBy(runs, ({ labels }) => labels),
    runs,
  };
}

/**
 * The groups `keysOf` puts each run in, by key in order of first appearance. A run is in each of its labels' and repositories' groups, so those groups' figures are not to be added up; the model and effort groups split the runs. PURE.
 * @param runs the runs to group
 * @param keysOf the keys of the groups a run is in
 */
function groupsBy(runs: readonly OutcomeRunView[], keysOf: (run: OutcomeRunView) => readonly string[]): OutcomeGroup[] {
  const groups = new Map<string, OutcomeRunView[]>();
  for (const run of runs) {
    const keys = keysOf(run);
    for (const key of keys.length === 0 ? [NONE] : keys) groups.set(key, [...(groups.get(key) ?? []), run]);
  }
  return [...groups].map(([key, members]) => groupOf(key, members));
}

/**
 * One group's figures over its runs. PURE.
 * @param key the group's key
 * @param runs the group's runs
 */
function groupOf(key: string, runs: readonly OutcomeRunView[]): OutcomeGroup {
  return {
    key, runs: ids(runs),
    cost: runs.reduce((sum, { cost }) => plus(sum, cost), NO_DOLLARS),
    reviewerCost: runs.reduce((sum, { reviewerCost }) => plus(sum, reviewerCost), NO_DOLLARS),
    roundsPerPr: roundsPerPrOf(runs),
    firstPass: rateOf(runs.filter(({ firstPass }) => firstPass !== null), ({ firstPass }) => firstPass === true),
    needsYou: rateOf(runs, ({ needsYou }) => needsYou > 0),
  };
}

function roundsPerPrOf(runs: readonly OutcomeRunView[]): OutcomeGroup["roundsPerPr"] {
  const opened = runs.filter(({ prs }) => prs.length > 0);
  const rounds = opened.reduce((sum, { rounds: each }) => sum + each, 0);
  const prs = opened.reduce((sum, { prs: each }) => sum + each.length, 0);
  return { value: prs === 0 ? null : rounds / prs, rounds, prs, runs: ids(opened) };
}

/** A rate over `of`, made by the runs `holds` accepts. PURE. */
function rateOf(of: readonly OutcomeRunView[], holds: (run: OutcomeRunView) => boolean): Rate {
  const made = of.filter(holds);
  return { value: of.length === 0 ? null : made.length / of.length, runs: ids(made), of: ids(of) };
}

/**
 * One run's figures, at `prices`. PURE.
 * @param record the run's latest record
 * @param prices the configured prices
 */
export function runViewOf(record: OutcomeRecord, prices: readonly PriceRow[]): OutcomeRunView {
  const reviewerCost = flooredByUnread(priced(prices, record.reviewerTokens ?? {}), record.reviews ?? []);
  const cost = plus(flooredByUnread(priced(prices, record.tokens), record.rounds), reviewerCost);
  const { run, ticket, at, model, effort, repos, labels, needsYou, final } = record;
  return { run, ticket, at, model, effort, repos, labels, prs: record.prs ?? [], rounds: record.rounds.length, needsYou, final, cost, reviewerCost, firstPass: firstPassOf(record) };
}

/** `tokens` priced at `prices`, model by model. A model with no price there makes the dollars a floor. PURE. */
function priced(prices: readonly PriceRow[], tokens: ModelTokens): Dollars {
  let usd = 0;
  let floor = false;
  for (const [model, each] of Object.entries(tokens)) {
    const cost = costAt(prices, model, { tokens: each });
    if (cost === null) floor = true;
    else usd += cost;
  }
  return { usd, floor };
}

/**
 * Whether the reviewer approved each of the run's reviewed pull requests at its first review; null when it reviewed none. The queue footer's suggestion counts runs by it too. PURE.
 * @param record the run's latest record
 */
export function firstPassOf(record: OutcomeRecord): boolean | null {
  const reviews = record.reviews ?? [];
  if (reviews.length === 0) return null;
  const first = new Map<string, string>();
  for (const { pr, verdict } of reviews) if (!first.has(pr)) first.set(pr, verdict);
  return [...first.values()].every((verdict) => verdict === "convinced");
}
