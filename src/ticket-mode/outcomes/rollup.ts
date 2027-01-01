// @ts-check

import type { ModelTokens, OutcomeRecord, PriceRow } from "./index.types.ts";
import { costAt } from "./prices.ts";
import type { Dollars, FloorMark, OutcomeGroup, OutcomeRunView, OutcomesView, OutcomeWindow, Rate, RollupPricing, RunKeys, RunTest } from "./rollup.types.ts";

/** The group of a run with no label, or no repository. */
export const NONE = "(none)";

const plus = (a: Dollars, b: Dollars): Dollars => ({ usd: a.usd + b.usd, floor: a.floor || b.floor });

const NO_DOLLARS: Dollars = { usd: 0, floor: false };

/** The dollars of `parts`, added up. PURE. */
const sumOf = (parts: readonly Dollars[]): Dollars => {
  let total = NO_DOLLARS;
  for (const part of parts) total = plus(total, part);
  return total;
};

/**
 * `dollars`, made a floor when one of the rounds or reviews behind them could not be read, or is a lower bound for a line it skipped. PURE.
 * @param dollars the dollars priced so far
 * @param spends the rounds or reviews behind them
 */
const flooredByMarks = (dollars: Dollars, spends: readonly FloorMark[]): Dollars =>
  ({ ...dollars, floor: dollars.floor || spends.some(({ unread, lowerBound }) => unread !== undefined || lowerBound === true) });

const ids = (runs: readonly OutcomeRunView[]): string[] => runs.map(({ run }) => run);

/**
 * The rollups of `records`, each run's latest, over `window`, at `prices`, labelled with what they are priced at. PURE.
 * @param records each run's latest record
 * @param window the window the runs must end in
 * @param pricing the prices the turns are priced at, and what the dollars are priced at
 * @param pricing.prices the configured prices
 * @param pricing.pricedAt what the dollars are priced at, as text
 */
export function rollupOf(records: readonly OutcomeRecord[], window: OutcomeWindow, pricing: RollupPricing): OutcomesView {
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

function groupsBy(runs: readonly OutcomeRunView[], keysOf: RunKeys): OutcomeGroup[] {
  const groups = new Map<string, OutcomeRunView[]>();
  for (const run of runs) {
    const keys = keysOrNone(keysOf(run));
    for (const key of keys) groups.set(key, [...(groups.get(key) ?? []), run]);
  }
  return [...groups].map(([key, members]) => groupOf(key, members));
}

/**
 * The keys of a run, or the group of a run with none. PURE.
 * @param keys the keys the run is in
 */
function keysOrNone(keys: readonly string[]): readonly string[] {
  return keys.length === 0 ? [NONE] : keys;
}

/**
 * One group's figures over its runs. PURE.
 * @param key the group's key
 * @param runs the group's runs
 */
function groupOf(key: string, runs: readonly OutcomeRunView[]): OutcomeGroup {
  return {
    key, runs: ids(runs),
    cost: sumOf(runs.map(({ cost }) => cost)),
    reviewerCost: sumOf(runs.map(({ reviewerCost }) => reviewerCost)),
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

/** A rate over `of`, made by the runs `isMade` accepts. PURE. */
function rateOf(of: readonly OutcomeRunView[], isMade: RunTest): Rate {
  const made = of.filter(isMade);
  return { value: of.length === 0 ? null : made.length / of.length, runs: ids(made), of: ids(of) };
}

/**
 * One run's figures, at `prices`. PURE.
 * @param record the run's latest record
 * @param prices the configured prices
 */
export function runViewOf(record: OutcomeRecord, prices: readonly PriceRow[]): OutcomeRunView {
  const reviewerCost = flooredByMarks(priced(prices, record.reviewerTokens ?? {}), record.reviews ?? []);
  const cost = plus(flooredByMarks(priced(prices, record.tokens), record.rounds), reviewerCost);
  const { run, ticket, at, model, effort, repos, labels, needsYou, final } = record;
  return { run, ticket, at, model, effort, repos, labels, prs: record.prs ?? [], rounds: record.rounds.length, needsYou, final, cost, reviewerCost, firstPass: firstPassOf(record) };
}

/** `tokens` priced at `prices`, model by model. A model with no price there makes the dollars a floor. PURE. */
function priced(prices: readonly PriceRow[], tokens: ModelTokens): Dollars {
  let usd = 0;
  let isFloor = false;
  for (const [model, each] of Object.entries(tokens)) {
    const cost = costAt(prices, model, { tokens: each });
    if (cost === null) isFloor = true;
    else usd += cost;
  }
  return { usd, floor: isFloor };
}

/**
 * Whether the reviewer approved each of the run's reviewed pull requests at its first review; null when it reviewed none. The queue footer's suggestion counts runs by it too. PURE.
 * @param record the run's latest record
 */
export function firstPassOf(record: Pick<OutcomeRecord, "reviews">): boolean | null {
  const reviews = record.reviews ?? [];
  if (reviews.length === 0) return null;
  const first = new Map<string, string>();
  for (const { pr, verdict } of reviews) if (!first.has(pr)) first.set(pr, verdict);
  return first.values().every((verdict) => verdict === "convinced");
}
