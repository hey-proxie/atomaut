/**
 * HEY-636: rollbacks and escaped defects over a fixture of merges and of what their descriptions say. 25 and 26 December are the period, 23 and 24 the one before.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { testEach } from "../../lib/test-each.ts";
import type { MergedPull, MergedPullFollows } from "../../plugins/contracts/code-host-merged-pulls.types.ts";
import type { RetroEvent } from "../retro-figures/record.types.ts";
import type { PartlyReadCase, UnknownCase } from "./quality.test.types.ts";
import { scorecardOf } from "./scorecard.ts";
import type { ScorecardFigure, ScorecardSources } from "./scorecard.types.ts";

const at = (month: number, day: number, clock = "00:00"): number => Date.parse(`2026-${month}-${String(day).padStart(2, "0")}T${clock}:00Z`);
const PERIOD = { since: at(12, 25), until: at(12, 27) };
const APP = "a11ign/app";
const url = (number: number): string => `https://github.com/${APP}/pull/${number}`;
const NOTHING: MergedPullFollows = { reverts: [], causedBy: [] };

const pull = (number: number, mergedAt: number, follows: MergedPullFollows | undefined = NOTHING): MergedPull => {
  const time = new Date(mergedAt).toISOString();
  return { url: url(number), repository: APP, number, openedAt: time, mergedAt: time, firstReviewAt: null, approvedAt: null, removals: [], ...(follows !== undefined && { follows }) };
};
const reverts = (...numbers: number[]): MergedPullFollows => ({ reverts: numbers.map(url), causedBy: [] });
const causedBy = (...causes: string[]): MergedPullFollows => ({ reverts: [], causedBy: causes });

/** T-1 to T-5 merged pull requests 1 to 5: T-1 long before, T-2 13 days before the period, T-3 in the period before, T-4 and T-5 in the period. */
const MERGED: readonly [string, number, number][] = [["T-1", 1, at(12, 1)], ["T-2", 2, at(12, 12, "12:00")], ["T-3", 3, at(12, 23)], ["T-4", 4, at(12, 25)], ["T-5", 5, at(12, 26, "12:00")]];
const EVENTS: RetroEvent[] = MERGED.map(([ticket, number, time]) => ({ ticket, repos: ["app"], kind: "merged", url: url(number), at: time }));

const OWN = MERGED.map(([, number, time]) => pull(number, time));

const sourcesOf = (later: readonly MergedPull[], more: Partial<ScorecardSources> = {}): ScorecardSources => ({
  record: { begun: at(11, 30), events: EVENTS }, outcomes: [], sendBacks: [], waitDays: { since: "2026-11-30", days: {} }, stalls: [], pulls: [{ repository: APP, pulls: [...OWN, ...later] }], removals: [], pullsBeforeRead: true,
  repositories: [APP], notRead: [], queue: { entries: [], max: 1, paused: false }, prices: [], ...more,
});

const figureOf = (sources: ScorecardSources, name: string): ScorecardFigure => present(scorecardOf(sources, PERIOD).figures.find((figure) => figure.name === name), name);
const ROLLBACKS = "rollbacks";
const DEFECTS = "escaped defects";
/** The rollbacks over the fixture with `later` merged as well. */
const rollbacksWith = (later: readonly MergedPull[]): number | null => figureOf(sourcesOf(later), ROLLBACKS).value;
/** The rollbacks when pull request 2 is reverted at `time`. */
const revertedAt = (time: number): number | null => rollbacksWith([pull(10, time, reverts(2))]);
const shown = ({ value, numerator, denominator, atLeast, tickets }: ScorecardFigure) => [value, numerator, denominator, atLeast, tickets];

test("HEY-636: a rollback counts within 14 days of the merge it reverts, each reverted pull request once, and not outside them", () => {
  const later = [
    pull(10, at(12, 25, "01:00"), reverts(1, 2)),
    pull(11, at(12, 25, "02:00"), reverts(4, 99)),
    pull(12, at(12, 25, "03:00"), reverts(4)),
    pull(13, at(12, 26), reverts(5)),
    pull(14, at(12, 24), reverts(3)),
  ];
  const figure = figureOf(sourcesOf(later), "rollbacks");
  assert.deepEqual(shown(figure), [2, 2, 4, undefined, ["T-2", "T-4"]], "not T-1's, over 14 days old; not T-5's, merged after the revert; T-3's was reverted before the period");
  assert.deepEqual([figure.before?.value, figure.before?.denominator], [1, 2]);
});

test("HEY-636: a revert more than 14 days after the merge is no rollback, and one at 14 days is", () => {
  const times = [at(12, 26, "12:00"), at(12, 26, "13:00")];
  assert.deepEqual(times.map(revertedAt), [1, 0]);
});

test("HEY-636: an escaped defect is a fix whose Caused-by: line names a pull request or a ticket merged in the 14 days before it, and reads at least", () => {
  const later = [
    pull(10, at(12, 25, "01:00"), causedBy(url(2), "T-3")),
    pull(11, at(12, 25, "02:00"), causedBy("T-4")),
    pull(12, at(12, 25, "03:00"), causedBy("T-1", url(1), url(99), "T-99")),
  ];
  const figure = figureOf(sourcesOf(later), DEFECTS);
  assert.deepEqual(shown(figure), [2, 2, 4, true, ["T-2", "T-3", "T-4"]]);
});

test("HEY-636: a pull request that names its own ticket with no earlier merge of it is no escaped defect", () => {
  const own = [pull(4, at(12, 25), causedBy("T-4"))];
  const sources = sourcesOf([], { pulls: [{ repository: APP, pulls: own }] });
  assert.equal(figureOf(sources, DEFECTS).value, null);
});

testEach("HEY-636: with no Caused-by: line that counts, escaped defects read unknown, never 0, while rollbacks read 0", [
  { name: "no line at all", later: [] },
  { name: "a line that names a merge too old", later: [pull(10, at(12, 25, "01:00"), causedBy("T-1"))] },
  { name: "a line of the period before only", later: [pull(10, at(12, 24), causedBy("T-3"))] },
], ({ later }) => {
  const defects = figureOf(sourcesOf(later), "escaped defects");
  assert.deepEqual([defects.value, defects.numerator, defects.atLeast], [null, null, undefined]);
  assert.match(String(defects.unknown), /no Caused-by: line/);
  assert.equal(rollbacksWith(later), 0);
});

/** The merges of a host of contract 5.17, which says of none what it follows. */
const SILENT = [{ repository: APP, pulls: MERGED.map(([, number, time]) => ({ ...pull(number, time), follows: undefined })) }];

function assertUnknown({ value, before, unknown }: ScorecardFigure, why: RegExp): void {
  assert.deepEqual([value, before], [null, null]);
  assert.match(String(unknown), why);
}

testEach<UnknownCase>("HEY-636: both figures of quality are unknown", [
  { name: "a host without the field", pulls: SILENT, why: /code host contract 5\.18/ },
  { name: "no code host", pulls: null, why: /merged pull requests were not read/ },
  { name: "no repository read", pulls: [{ repository: APP, pulls: null }], why: /merged pull requests were not read/ },
], ({ pulls, why }) => {
  for (const name of [ROLLBACKS, DEFECTS]) assertUnknown(figureOf(sourcesOf([], { pulls }), name), why);
});

/** A merge of another repository by a host that does not say what it follows. */
const UNSAID: MergedPull = { ...pull(50, at(12, 25)), url: "https://github.com/a11ign/other/pull/50", follows: undefined };

testEach<PartlyReadCase>("HEY-636: with part of what the merges follow not read, what was found is a floor and none found is unknown", [
  { name: "a repository not read", unread: [{ repository: "a11ign/other", pulls: null }] },
  { name: "a pull request that does not say", unread: [{ repository: "a11ign/other", pulls: [UNSAID] }] },
], ({ unread }) => {
  const withSome = (later: readonly MergedPull[]) => figureOf(sourcesOf(later, { pulls: [{ repository: APP, pulls: [...OWN, ...later] }, ...unread] }), "rollbacks");
  const found = withSome([pull(10, at(12, 25, "01:00"), reverts(4))]);
  assert.deepEqual([found.value, found.atLeast, found.before], [1, true, null]);
  assert.deepEqual([withSome([]).value, withSome([]).numerator], [null, null]);
});

test("HEY-636: a record that does not reach 14 days before the period makes the counts floors", () => {
  const record = { begun: at(12, 20), events: EVENTS };
  const later = [pull(10, at(12, 25, "01:00"), reverts(4))];
  assert.equal(figureOf(sourcesOf(later, { record }), ROLLBACKS).atLeast, true);
});

test("HEY-636: a period before that looks further back than the record keeps its lines is a floor", () => {
  const long = { since: at(12, 10), until: at(12, 27) };
  const figure = scorecardOf(sourcesOf([], { record: { begun: at(10, 1), events: EVENTS } }), long).figures.find(({ name }) => name === ROLLBACKS);
  assert.equal(figure?.before?.atLeast, true);
});

test("HEY-636: a revert merged as the period ends is not of the period", () => {
  const later = [pull(10, PERIOD.until, reverts(4))];
  assert.equal(rollbacksWith(later), 0);
});

test("HEY-636: a period in which nothing merged has no rollback, and is not unknown", () => {
  const sources = sourcesOf([], { pulls: [{ repository: APP, pulls: [] }] });
  assert.equal(figureOf(sources, ROLLBACKS).value, 0);
});

test("HEY-636: a record that has not begun holds no merges", () => {
  const sources = sourcesOf([], { record: { begun: null, events: EVENTS } });
  assert.equal(scorecardOf(sources, PERIOD).coverage.mergeEvents, null);
});

test("HEY-636: successes whose 14 days have not ended are shown as still open to follow-up", () => {
  const { leftOut } = figureOf(sourcesOf([]), "rollbacks");
  assert.deepEqual(leftOut, [{ why: "successful tickets still open to follow-up, their 14 days not ended", count: 2 }]);
  const late = { since: at(12, 25), until: at(12, 25) + 20 * 86_400_000 };
  const { figures } = scorecardOf(sourcesOf([]), late);
  assert.deepEqual(present(figures.find(({ name }) => name === ROLLBACKS), ROLLBACKS).leftOut, []);
});
