import type { ScorecardFigure } from "../api/types.ts";
import { isNoneFinished, rowOf, scorecardAsk } from "./scorecard-model.ts";

const DAY = 86_400_000;
const NOW = Date.parse("2027-01-01T00:00:00Z");
const search = (from: number, to: number): string => `?from=${from}&to=${to}`;
const query = (since: number, until: number): string => `?since=${since}&until=${until}`;

const figure = (more: Partial<ScorecardFigure> = {}): ScorecardFigure => ({ name: "rollbacks", unit: "count", value: 3, numerator: 3, denominator: 8, leftOut: [], tickets: [], before: null, ...more });
const before = (value: number | null, more: Partial<NonNullable<ScorecardFigure["before"]>> = {}) => ({ value, numerator: value, denominator: 8, leftOut: [], ...more });

describe("the period the scorecard is asked for (HEY-636)", () => {
  it.each([
    ["a page with no period asks for the default one", "", { query: "", isShortened: false }],
    ["a week within reach is asked as it is", search(NOW - 7 * DAY, NOW), { query: query(NOW - 7 * DAY, NOW), isShortened: false }],
    ["a week that ends later than now ends now", search(NOW - 3 * DAY, NOW + 4 * DAY), { query: query(NOW - 3 * DAY, NOW), isShortened: false }],
    ["a month is cut to the longest period", search(NOW - 30 * DAY, NOW), { query: query(NOW - 17 * DAY, NOW), isShortened: true }],
    ["a week that begins out of reach is cut there", search(NOW - 20 * DAY, NOW - 13 * DAY), { query: query(NOW - 17 * DAY, NOW - 13 * DAY), isShortened: true }],
    ["a week out of reach asks for nothing", search(NOW - 30 * DAY, NOW - 23 * DAY), { query: null, why: "The scorecard reaches 17 days back, and this period ends before that." }],
    ["a week that has not begun asks for nothing", search(NOW + DAY, NOW + 8 * DAY), { query: null, why: "This period has not begun." }],
    ["dates are read as the page's own read takes them", "?from=2026-12-25&to=2026-12-31", { query: query(Date.parse("2026-12-25"), Date.parse("2026-12-31")), isShortened: false }],
  ])("%s", (_name, asked, answer) => {
    expect(scorecardAsk(asked, NOW)).toEqual(answer);
  });
});

describe("a figure as its row", () => {
  it.each([
    ["a rise", figure({ before: before(1) }), "+2 (before: 1)"],
    ["a fall", figure({ before: before(5) }), "−2 (before: 5)"],
    ["no move", figure({ before: before(3) }), "no change (before: 3)"],
    ["a share in points", figure({ unit: "share", value: 0.5, before: before(0.75) }), "−25 points (before: 75%)"],
    ["dollars", figure({ unit: "usd per ticket", value: 8, before: before(5.5) }), "+$2.5 (before: $5.5)"],
    ["a floor now gives no difference", figure({ atLeast: true, before: before(1) }), "before: 1"],
    ["a floor before gives no difference", figure({ before: before(1, { atLeast: true }) }), "before: at least 1"],
    ["an unknown before", figure({ before: before(null) }), "before: unknown"],
    ["no period before", figure(), "no figure for the period before"],
  ])("words %s", (_name, given, change) => {
    expect(rowOf(given).change).toBe(change);
  });

  it("says a floor, an estimate and what was left out", () => {
    const row = rowOf(figure({ atLeast: true, estimate: "from acts", leftOut: [{ why: "no review on record", count: 2 }] }));
    expect([row.value, row.isEstimate, row.outOf, row.notes]).toEqual(["at least 3", true, "3 of 8", ["from acts", "2 left out: no review on record"]]);
  });

  it("labels no unknown figure an estimate, and shows it as unknown with its reason", () => {
    const row = rowOf(figure({ value: null, numerator: null, unknown: "not read", estimate: "from acts" }));
    expect([row.value, row.isEstimate, row.outOf, row.notes]).toEqual(["unknown", false, "unknown", ["not read"]]);
  });
});

const perDay = (more: Partial<ScorecardFigure>) => [figure({ unit: "tickets per day", value: 0, numerator: 0, ...more })];

describe("a period with no finished ticket", () => {
  it.each([
    ["a count of 0", perDay({}), true],
    ["a ticket finished", perDay({ numerator: 1 }), false],
    ["an unknown count", perDay({ value: null, numerator: null }), false],
    ["a floor of 0", perDay({ atLeast: true }), false],
    ["a ticket left out", perDay({ leftOut: [{ why: "state not known", count: 1 }] }), false],
  ])("is told by %s", (_name, figures, isNone) => {
    expect(isNoneFinished(figures)).toBe(isNone);
  });
});
