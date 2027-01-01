/** The scorecard of a period beside the one before (HEY-636), for the whole board and each repository. PURE. */
import { withoutKeys } from "../../lib/values/without-keys.ts";
import { coverageOf } from "../retro-figures/coverage.ts";
import type { Window } from "../retro-figures/figures.types.ts";
import { DEFINITIONS } from "./definitions.ts";
import type { FigureDefinition, Ground, Measure, Measured, Scorecard, ScorecardFigure, ScorecardSources, TicketFacts } from "./scorecard.types.ts";
import { ticketsOf } from "./tickets.ts";

/** What a source that was not read is called where a figure is unknown for it. */
const NOT_READ: Readonly<Record<string, string>> = {
  record: "the record of runs was not read", outcomes: "the outcome log was not read", waitDays: "the waits on files were not read",
  queue: "the board's queue was not read", prices: "the price table was not read",
};

const MERGES_MISSING = "merges of part of the period are on no record that was read";

/** A figure that would read high with merges missing is not given. */
const WITHHELD: Pick<Measure, "value" | "atLeast" | "unknown"> = { value: null, atLeast: undefined, unknown: MERGES_MISSING };

/** The scorecard of `window` from `sources`, the period before being as long and ending where `window` begins. */
export function scorecardOf(sources: ScorecardSources, window: Window): Scorecard {
  const ground = groundOf(sources, window);
  const tickets = ticketsOf(sources);
  const repositories = [...new Set(tickets.flatMap((ticket) => ticket.repositories))].toSorted((one, two) => one.localeCompare(two));
  return {
    v: 1, figures: figuresOf(ground, tickets),
    repositories: repositories.map((repository) => ({ repository, figures: figuresOf(ground, tickets.filter((ticket) => ticket.repositories.includes(repository))) })),
    coverage: Object.fromEntries(Object.entries(ground.coverage).map(([source, from]) => [source, from === null || !Number.isFinite(from) ? null : new Date(from).toISOString()])),
  };
}

/** The periods of `window` and from when each of the `sources` holds records. PURE. */
function groundOf(sources: ScorecardSources, window: Window): Ground {
  const before = { since: window.since - (window.until - window.since), until: window.since };
  const coverage = coverageOf(sources, window);
  return { sources, window, before, coverage: { ...coverage, pulls: areMergesRead(sources) ? coverage.pulls : null } };
}

/** Whether the code host gave the merged `pulls` of every repository for the period. PURE. */
const areMergesRead = ({ pulls }: ScorecardSources): boolean => pulls !== null && pulls.length > 0 && pulls.every((each) => each.pulls !== null);

/** Each figure over `tickets`, on `ground`. PURE. */
const figuresOf = (ground: Ground, tickets: readonly TicketFacts[]): ScorecardFigure[] => DEFINITIONS.map((definition) => figureOf(definition, ground, tickets));

/** The figure `definition` names over `tickets` on `ground`, with the one of the period before. PURE. */
function figureOf(definition: FigureDefinition, ground: Ground, tickets: readonly TicketFacts[]): ScorecardFigure {
  const { name, unit, needs, measure } = definition;
  const missing = needs.find((source) => !isRead(ground.sources, source));
  if (missing !== undefined) return { name, unit, value: null, numerator: null, denominator: null, leftOut: [], unknown: NOT_READ[missing], tickets: [], before: null };
  const measured = measure({ window: ground.window, tickets });
  const before = isCoveredFrom(definition, ground, ground.before.since) ? beforeOf(measure({ window: ground.before, tickets })) : null;
  return { name, unit, ...qualified(definition, ground, measured), tickets: measured.tickets ?? [], before };
}

/** Whether every source in the `covers` of a definition reaches back to `since` by the `coverage` of a ground; never for one that covers none. PURE. */
const isCoveredFrom = ({ covers }: FigureDefinition, { coverage }: Ground, since: number): boolean =>
  covers.length > 0 && covers.every((source) => (coverage[source] ?? Infinity) <= since);

/** The units of a ratio over what was counted, which a partial record does not make a floor. */
const RATIOS: ReadonlySet<string> = new Set(["share", "usd per ticket", "rounds per ticket"]);

/** What was `measured` of a figure, as it may be said when the sources of `definition` do not reach back over the whole period of `ground`. PURE. */
function qualified(definition: FigureDefinition, ground: Ground, measured: Measured): Measure {
  const measure = beforeOf(measured);
  if (measure.value === null || isCoveredFrom(definition, ground, ground.window.since)) return measure;
  if (definition.needsEveryMerge === true && !areMergesRead(ground.sources)) return { ...measure, ...WITHHELD };
  return RATIOS.has(definition.unit) ? measure : { ...measure, atLeast: true };
}

const beforeOf = (measured: Measured): Measure => withoutKeys(measured, "tickets");

/** Whether `source` is among those `sources` hold. PURE. */
function isRead(sources: ScorecardSources, source: string): boolean {
  const read: Readonly<Record<string, unknown>> = { record: sources.record, outcomes: sources.outcomes, waitDays: sources.waitDays, queue: sources.queue, prices: sources.prices };
  return read[source] !== null;
}
