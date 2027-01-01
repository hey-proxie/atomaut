/**
 * HEY-636: the scorecard over a fixture of retries, a ticket with two pull requests, a reopened ticket, duplicate events, missing cost and overlapping waits. Every total here is worked out by hand from the fixture.
 *
 * 25 and 26 December are the period, 23 and 24 the one before. One million input tokens of model `m` cost $1.
 * The period spends $16: T-1 7 (rounds 1, 1, 2 and three reviews), T-2 3 (a round of 2 and a review; its other round unread), T-3 1, T-4 3, T-5 1, T-6 1.
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { testEach } from "../../lib/test-each.ts";
import { withoutKeys } from "../../lib/values/without-keys.ts";
import type { MergedPull } from "../../plugins/contracts/code-host-merged-pulls.types.ts";
import type { OutcomeRecord, OutcomeReview, OutcomeRound } from "../outcomes/index.types.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import { retroAnswer } from "../retro-figures/figures.ts";
import type { Sources } from "../retro-figures/figures.types.ts";
import { loadRetroRecord, retroEventsPath } from "../retro-figures/record.ts";
import type { RetroEvent } from "../retro-figures/record.types.ts";
import { retroText } from "../retro-figures/text.ts";
import type { Run } from "./scorecard.test.types.ts";
import { scorecardOf } from "./scorecard.ts";
import type { Scorecard, ScorecardFigure, ScorecardSources } from "./scorecard.types.ts";

const HOUR = 3_600_000;
const at = (day: number, clock = "00:00"): number => Date.parse(`2026-12-${day}T${clock}:00Z`);
const PERIOD = { since: at(25), until: at(27) };
const APP = "a11ign/app";
const url = (number: number): string => `https://github.com/${APP}/pull/${number}`;
const PRICES = [{ model: "m", input: 1, output: 0, cacheRead: 0 }];

const dollars = (usd: number) => ({ m: { input: usd * 1_000_000, output: 0, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0 } });
const round = (ended: number, usd: number | null, outcome = "ready-pr"): OutcomeRound =>
  ({ startedAt: null, endedAt: ended, outcome, ...(usd === null ? { unread: "no transcript" } : { tokens: dollars(usd) }) });
const review = (pull: number, posted: number, verdict = "convinced"): OutcomeReview => ({ pr: url(pull), head: "h", verdict, posted, at: posted, tokens: dollars(1) });

const record = (ticket: string, { since, rounds, prs = [], reviews }: Run): OutcomeRecord => {
  const last = present(rounds.at(-1), "a round");
  return { v: 1, run: `${ticket}@${since}`, ticket, at: last.endedAt, model: "m", effort: "high", repos: ["app"], labels: [], prs: prs.map(url), rounds, ...(reviews !== undefined && { reviews }), final: last.outcome, needsYou: 0, wallMs: 0, tokens: {} };
};

const event = (ticket: string, kind: RetroEvent["kind"], more: Partial<RetroEvent> & Pick<RetroEvent, "at">): RetroEvent => ({ ticket, repos: ["app"], kind, ...more });
const merged = (ticket: string, pull: number, time: number): RetroEvent => event(ticket, "merged", { at: time, url: url(pull) });

const EVENTS: RetroEvent[] = [
  event("T-1", "queued", { at: at(25, "00:00") }), event("T-1", "requeued", { at: at(25, "01:00"), why: "retry" }),
  event("T-1", "wait", { at: at(25, "02:00"), on: "ticket" }), event("T-1", "wake", { at: at(25, "03:00") }),
  merged("T-1", 1, at(25, "08:00")), merged("T-1", 1, at(25, "08:00")), merged("T-1", 2, at(25, "09:00")),
  merged("T-2", 3, at(25, "10:00")),
  merged("T-3", 4, at(25, "11:00")), event("T-3", "queued", { at: at(25, "12:00") }),
  event("T-4", "wait", { at: at(25, "05:00"), on: "ticket" }), event("T-4", "wake", { at: at(25, "06:00") }),
  merged("T-6", 6, at(26, "10:00")),
  merged("T-7", 8, at(23, "10:00")),
];

const FIRST_RUN = record("T-1", { since: at(25, "00:10"), rounds: [round(at(25, "01:00"), 1, "needs-human")] });
const SECOND_RUN = record("T-1", {
  since: at(25, "01:30"), prs: [1, 2], rounds: [round(at(25, "02:00"), 1), round(at(25, "07:00"), 2, "reviewed")],
  reviews: [review(1, at(25, "04:00")), review(2, at(25, "05:00"), "not-convinced"), review(2, at(25, "06:00"))],
});

const OUTCOMES: OutcomeRecord[] = [
  record("T-0", { since: at(20), rounds: [round(at(20), 9)] }),
  FIRST_RUN, SECOND_RUN, SECOND_RUN,
  record("T-2", { since: at(25), prs: [3], rounds: [round(at(25, "09:00"), null), round(at(25, "09:30"), 2)], reviews: [review(3, at(25, "09:40"))] }),
  record("T-3", { since: at(25), prs: [4], rounds: [round(at(25, "10:00"), 1)] }),
  record("T-4", { since: at(25), rounds: [round(at(25, "06:00"), 3, "failed")] }),
  record("T-5", { since: at(25), rounds: [round(at(25, "06:00"), 1, "checked")] }),
  record("T-6", { since: at(26), prs: [6, 7], rounds: [round(at(26, "09:00"), 1)] }),
  record("T-7", { since: at(23), prs: [8], rounds: [round(at(23, "09:00"), 4)] }),
];

/** T-1's files wait lies half over its wait on a ticket: 02:00 to 04:00 is two hours, not two and a half. */
const WAIT_DAYS = { since: "2026-12-20", days: { "2026-12-25": { waits: { "T-1>T-9": { key: "T-1", on: "T-9", kind: "files" as const, since: at(25, "02:30"), seen: at(25, "04:00"), merged: true } } } } };

const QUEUE: Queue = { entries: [], max: 1, paused: false };

const SOURCES: ScorecardSources = {
  record: { begun: at(20), events: EVENTS }, outcomes: OUTCOMES, sendBacks: [], waitDays: WAIT_DAYS, stalls: [], pulls: [], removals: [], pullsBeforeRead: true, repositories: [APP], notRead: [],
  queue: QUEUE, prices: PRICES,
};

const READS = { queue: QUEUE, prices: PRICES };

/** The pull request of a merged event, at `address` and merged at `time`, as the code host gives it: the one at number 20 reverts number 3. */
const hosted = ({ url: address = "", at: time }: RetroEvent): MergedPull => {
  const mergedAt = new Date(time).toISOString();
  const reverts = address === url(20) ? [url(3)] : [];
  return { url: address, repository: APP, number: 1, openedAt: mergedAt, mergedAt, firstReviewAt: null, approvedAt: null, removals: [], follows: { reverts, causedBy: [] } };
};

const cardOf = (more: Partial<ScorecardSources> = {}): Scorecard => scorecardOf({ ...SOURCES, ...more }, PERIOD);
const figureOf = (card: Scorecard, name: string): ScorecardFigure => present(card.figures.find((figure) => figure.name === name), name);
const shown = ({ value, numerator, denominator }: Pick<ScorecardFigure, "value" | "numerator" | "denominator">) => [value, numerator, denominator];

testEach("HEY-636: a total of the period, worked out by hand, beside the period before", [
  { name: "successful tickets per day", now: [1, 2, 2], before: [0.5, 1, 2], tickets: ["T-1", "T-2"] },
  { name: "first-pass approval", now: [0.5, 1, 2], before: [null, 0, 0], tickets: ["T-2"] },
  { name: "review rounds per successful ticket", now: [2, 4, 2], before: [null, 0, 0], tickets: ["T-1", "T-2"] },
  { name: "cost per successful ticket", now: [8, 16, 2], before: [4, 4, 1], tickets: ["T-1", "T-2"] },
  { name: "time blocked by other agents", now: [3 * HOUR, 3 * HOUR, 2], before: [0, 0, 0], tickets: ["T-1", "T-4"] },
  { name: "tickets reopened", now: [1, 1, 5], before: [0, 0, 1], tickets: ["T-3"] },
  { name: "tickets with nothing to build", now: [1, 1, 6], before: [0, 0, 1], tickets: ["T-5"] },
], ({ name, now, before, tickets }) => {
  const figure = figureOf(cardOf(), name);
  assert.deepEqual([shown(figure), shown(present(figure.before, "the period before")), figure.tickets.toSorted((one, two) => one.localeCompare(two))], [now, before, tickets]);
});

test("HEY-636: a round with unread tokens makes the cost a floor, and a pull request of unknown state leaves its ticket out and says so", () => {
  const card = cardOf();
  assert.equal(figureOf(card, "cost per successful ticket").atLeast, true);
  assert.equal(present(figureOf(card, "cost per successful ticket").before, "the period before").atLeast, undefined);
  assert.deepEqual(figureOf(card, "successful tickets per day").leftOut, [{ why: "the state of a pull request is not known", count: 1 }]);
  assert.deepEqual(figureOf(card, "first-pass approval").leftOut, []);
});

test("HEY-636: a successful ticket with no review or no round on record is left out or makes a floor, never counted as 0", () => {
  const card = cardOf({ outcomes: OUTCOMES.filter(({ ticket }) => ticket !== "T-2") });
  assert.deepEqual(figureOf(card, "first-pass approval").leftOut, [{ why: "no review on record", count: 1 }]);
  const cost = figureOf(card, "cost per successful ticket");
  assert.deepEqual([cost.value, cost.atLeast, cost.leftOut], [6.5, true, [{ why: "no round on record", count: 1 }]]);
});

/** What the code host says of the fixture's merged pull requests, with one more, of no ticket, that reverts T-2's. */
const HOSTED_WITH_REVERT = [{ repository: APP, pulls: [...EVENTS.filter(({ kind }) => kind === "merged"), merged("", 20, at(26, "12:00"))].map((each) => hosted(each)) }];

test("HEY-636: the fixture with a rollback gives its totals beside those of its retries, two pull requests, missing cost and overlapping waits", () => {
  const card = cardOf({ pulls: HOSTED_WITH_REVERT });
  const totals = ["successful tickets per day", "cost per successful ticket", "time blocked by other agents", "rollbacks"].map((name) => shown(figureOf(card, name)));
  assert.deepEqual(totals, [[1, 2, 2], [8, 16, 2], [3 * HOUR, 3 * HOUR, 2], [1, 1, 6]]);
});

testEach("HEY-636: figures nothing yet records read unknown, never 0", [
  { name: "completed without a person" }, { name: "active human minutes per successful ticket" }, { name: "time waiting for a reply" },
  { name: "escaped defects" }, { name: "rollbacks" }, { name: "repeated escalations" },
], ({ name }) => {
  const figure = figureOf(cardOf(), name);
  assert.deepEqual([shown(figure), figure.before, typeof figure.unknown], [[null, null, null], null, "string"]);
});

testEach("HEY-636: a source that was not read makes its figures unknown and leaves the others", [
  { name: "the queue", more: { queue: null }, unknown: "successful tickets per day", known: "time blocked by other agents" },
  { name: "the record", more: { record: null }, unknown: "tickets reopened", known: "tickets with nothing to build" },
  { name: "the outcome log", more: { outcomes: null }, unknown: "cost per successful ticket", known: "successful tickets per day" },
  { name: "the price table", more: { prices: null }, unknown: "cost per successful ticket", known: "review rounds per successful ticket" },
  { name: "the waits on files", more: { waitDays: null }, unknown: "time blocked by other agents", known: "successful tickets per day" },
], ({ more, unknown, known }) => {
  const card = cardOf(more);
  assert.equal(figureOf(card, unknown).value, null);
  assert.match(present(figureOf(card, unknown).unknown, "why"), /not read/);
  assert.notEqual(figureOf(card, known).value, null);
});

test("HEY-636: with no successful ticket, or none with priced tokens, the cost is unknown and the spend is still shown", () => {
  const none = figureOf(cardOf({ record: { begun: at(20), events: [] } }), "cost per successful ticket");
  assert.deepEqual([shown(none), none.unknown], [[null, 16, 0], "no successful ticket in the period"]);
  const unpriced = figureOf(cardOf({ prices: [] }), "cost per successful ticket");
  assert.deepEqual(shown(unpriced), [null, null, 2]);
});

test("HEY-636: a period before that the record does not cover is null, and a period it covers only in part is a floor", () => {
  const late = cardOf({ record: { begun: at(24), events: EVENTS } });
  assert.equal(figureOf(late, "successful tickets per day").before, null);
  assert.equal(figureOf(late, "successful tickets per day").atLeast, undefined);
  const partial = figureOf(cardOf({ record: { begun: at(25, "12:00"), events: EVENTS } }), "successful tickets per day");
  assert.equal(partial.atLeast, true);
  assert.equal(late.coverage.record, "2026-12-24T00:00:00.000Z");
  assert.equal(cardOf({ record: null }).coverage.record, null);
});

const HOSTED_NONE = [{ repository: APP, pulls: [] }];

test("HEY-636: where merges of part of the period may be missing the cost is unknown, and not where the code host gave them all", () => {
  const short = { record: { begun: at(25, "12:00"), events: EVENTS } };
  const unread = figureOf(cardOf({ ...short, pulls: [{ repository: APP, pulls: null }] }), "cost per successful ticket");
  assert.deepEqual([unread.value, unread.atLeast, unread.unknown, unread.numerator], [null, undefined, "merges of part of the period are on no record that was read", 16]);
  assert.equal(figureOf(cardOf({ ...short, pulls: HOSTED_NONE }), "cost per successful ticket").value, 8);
  assert.equal(cardOf({ pulls: null }).coverage.pulls, null);
  assert.equal(cardOf({ pulls: HOSTED_NONE, pullsBeforeRead: false }).coverage.pulls, "2026-12-25T00:00:00.000Z");
});

const after = (...events: RetroEvent[]) => cardOf({ record: { begun: at(20), events: [...EVENTS, ...events] } });
const later = (kind: RetroEvent["kind"], clock: string, why?: string): RetroEvent => {
  const time = at(25, clock);
  return event("T-2", kind, { at: time, ...(why !== undefined && { why }) });
};

testEach("HEY-636: only a queue or retry outside a plan reopens a merged ticket", [
  { name: "a talk or review session started", events: [later("started", "13:00")], successes: ["T-1", "T-2"], reopenings: 1 },
  { name: "a next pass, its last run ending with no merge", events: [later("requeued", "13:00", "next-pass"), later("started", "14:00")], successes: ["T-1", "T-2"], reopenings: 1 },
  { name: "the board's retry in the middle of a plan", events: [later("requeued", "13:00", "next-step"), later("requeued", "14:00", "retry")], successes: ["T-1", "T-2"], reopenings: 1 },
  { name: "a queue at the very time of the merge", events: [later("queued", "10:00")], successes: ["T-1", "T-2"], reopenings: 1 },
  { name: "queued again", events: [later("queued", "13:00")], successes: ["T-1"], reopenings: 2 },
], ({ events, successes, reopenings }) => {
  const card = after(...events);
  assert.deepEqual([figureOf(card, "successful tickets per day").tickets, figureOf(card, "tickets reopened").value], [successes, reopenings]);
});

testEach("HEY-636: a requeue written before its reason was kept reopens a merged ticket, unless the queue's run log shows it did not", [
  { name: "no reason anywhere", why: undefined, successes: ["T-1"], reopenings: 2 },
  { name: "the run log says a next step", why: "next-step", successes: ["T-1", "T-2"], reopenings: 1 },
  { name: "the run log says a retry", why: "retry", successes: ["T-1"], reopenings: 2 },
], ({ why, successes, reopenings }) => {
  const time = at(25, "13:00");
  const runLog = why === undefined ? {} : { "T-2": [{ kind: "requeued", why, at: time }] };
  const queue = { ...QUEUE, runLog } as unknown as Queue;
  const card = cardOf({ queue, record: { begun: at(20), events: [...EVENTS, later("requeued", "13:00")] } });
  assert.deepEqual([figureOf(card, "successful tickets per day").tickets, figureOf(card, "tickets reopened").value], [successes, reopenings]);
});

test("HEY-636: a pull request a retry replaced does not hold its ticket, and one the queue still names does", () => {
  const first = record("T-2", { since: at(24), prs: [31], rounds: [round(at(24, "09:00"), 1)] });
  const card = cardOf({ outcomes: [...OUTCOMES, first] });
  assert.deepEqual(figureOf(card, "successful tickets per day").tickets, ["T-1", "T-2"]);
  const named = { outcome: { kind: "ready-pr", prs: [{ repo: APP, url: url(31) }] } };
  const queue = entry(named);
  assert.deepEqual(figureOf(cardOf({ outcomes: [...OUTCOMES, first], queue }), "successful tickets per day").tickets, ["T-1"]);
});

test("HEY-636: a pull request a retry replaced still dates its ticket when the board saw it merge", () => {
  const first = record("T-2", { since: at(24), prs: [31], rounds: [round(at(24, "09:00"), 1)] });
  const events = [...EVENTS, merged("T-2", 31, at(27, "01:00"))];
  const card = cardOf({ outcomes: [...OUTCOMES, first], record: { begun: at(20), events } });
  assert.deepEqual(figureOf(card, "successful tickets per day").tickets, ["T-1"]);
});

test("HEY-636: a code host with no repository to read has given no merges", () => {
  assert.equal(cardOf({ pulls: [] }).coverage.pulls, null);
});

test("HEY-636: a queued run's wait on a blocker counts as time blocked, and a short repository name is read as the full one", () => {
  const waits = { "T-2>T-9": { key: "T-2", on: "T-9", kind: "blocker" as const, since: at(25, "01:00"), seen: at(25, "02:00"), merged: false } };
  const waitDays = { since: "2026-12-20", days: { "2026-12-25": { waits } } };
  const card = cardOf({ waitDays, repositories: [] });
  assert.equal(figureOf(card, "time blocked by other agents").value, 3 * HOUR);
  assert.deepEqual(card.repositories.map(({ repository }) => repository), [APP]);
});

const entry = (more: Record<string, unknown>): Queue =>
  ({ ...QUEUE, entries: [{ ticket: { key: "T-2" }, repos: ["app"], phase: "finished", ...more } as unknown as Queue["entries"][number]] });
const OPEN = { outcome: { kind: "ready-pr", prs: [{ repo: APP, url: url(3) }, { repo: APP, url: url(30) }] } };

testEach("HEY-636: what the queue holds of a ticket with a merged pull request", [
  { name: "a next step or run queued", more: { phase: "queued" }, successes: ["T-1"] },
  { name: "a run at work", more: { phase: "running" }, successes: ["T-1"] },
  { name: "work declared left to do", more: { partial: "step 2 of 3" }, successes: ["T-1"] },
  { name: "work a person completed", more: { partial: "step 2 of 3", completedBy: "person" }, successes: ["T-1", "T-2"] },
  { name: "another pull request open", more: OPEN, successes: ["T-1"] },
  { name: "another pull request closed", more: { ...OPEN, pullStates: { [url(30)]: "closed" } }, successes: ["T-1", "T-2"] },
], ({ more, successes }) => {
  const queue = entry(more);
  assert.deepEqual(figureOf(cardOf({ queue }), "successful tickets per day").tickets, successes);
});

test("HEY-636: a ticket is dated at its last merge, as the code host says it, and one merged again after it was reopened succeeds again", () => {
  const hosted = [{ repository: APP, pulls: [{ url: url(2), repository: APP, number: 2, openedAt: "2026-12-24T00:00:00Z", mergedAt: "2026-12-24T12:00:00Z", firstReviewAt: null, approvedAt: null, removals: [] }] }];
  assert.equal(figureOf(cardOf({ pulls: hosted }), "successful tickets per day").value, 1, "the last merge is still on the 25th");
  const again = { begun: at(20), events: [...EVENTS, merged("T-3", 40, at(26, "01:00"))] };
  const card = cardOf({ record: again });
  assert.deepEqual(figureOf(card, "successful tickets per day").tickets, ["T-1", "T-2", "T-3"]);
  assert.equal(figureOf(card, "tickets reopened").value, 1);
  const retried = cardOf({ record: { begun: at(20), events: [...EVENTS, event("T-2", "requeued", { at: at(25, "13:00"), why: "retry" })] } });
  assert.deepEqual([figureOf(retried, "successful tickets per day").tickets, figureOf(retried, "tickets reopened").value], [["T-1"], 2]);
  const stepped = cardOf({ record: { begun: at(20), events: [...EVENTS, event("T-2", "requeued", { at: at(25, "13:00"), why: "next-step" })] } });
  assert.equal(figureOf(stepped, "tickets reopened").value, 1);
});

test("HEY-636: the code host's time of a merge dates the ticket over the time the board saw it", () => {
  const early = { url: url(3), repository: APP, number: 3, openedAt: "2026-12-24T00:00:00Z", mergedAt: "2026-12-24T12:00:00Z", firstReviewAt: null, approvedAt: null, removals: [] };
  const card = cardOf({ pulls: [{ repository: APP, pulls: [early] }] });
  assert.deepEqual(figureOf(card, "successful tickets per day").tickets, ["T-1"]);
});

test("HEY-636: a wait is counted from where the period begins, and one with no end is left out of its own period only", () => {
  const waits = { "T-2>T-9": { key: "T-2", on: "T-9", kind: "files" as const, since: at(24, "23:00"), seen: at(25, "01:00"), merged: true } };
  const waitDays = { since: "2026-12-20", days: { "2026-12-25": { waits } } };
  const unended = [event("T-1", "wait", { at: at(23, "01:00"), on: "ticket" }), event("T-1", "finished", { at: at(23, "02:00") })];
  const figure = figureOf(cardOf({ waitDays, record: { begun: at(20), events: unended } }), "time blocked by other agents");
  assert.deepEqual([figure.value, figure.leftOut, present(figure.before, "the period before").leftOut], [HOUR, [], [{ why: "waits with no end on record", count: 1 }]]);
});

test("HEY-636: a record that begins with the period covers it", () => {
  const card = cardOf({ record: { begun: PERIOD.since, events: EVENTS } });
  assert.equal(figureOf(card, "successful tickets per day").atLeast, undefined);
});

test("HEY-636: each repository has its own figures and denominators, and a ticket in two counts in both", () => {
  const events = EVENTS.map((each) => (each.ticket === "T-2" ? { ...each, repos: ["app", "web"] } : each));
  const card = cardOf({ record: { begun: at(20), events }, repositories: [APP, "a11ign/web"] });
  assert.deepEqual(card.repositories.map(({ repository, figures }) => [repository, present(figures[0], "successes").numerator]), [[APP, 2], ["a11ign/web", 1]]);
  assert.equal(card.v, 1);
});

/** A record as a board before HEY-636 wrote it: a requeue does not say why. */
function oldSources(): Sources {
  const stateDirectory = temporaryDirectory("scorecard-old-");
  mkdirSync(dirname(retroEventsPath(stateDirectory)), { recursive: true });
  const lines = [{ kind: "begun", at: at(20) }, ...EVENTS.map(({ why: _why, ...rest }) => rest)];
  writeFileSync(retroEventsPath(stateDirectory), lines.map((line) => JSON.stringify(line)).join("\n"));
  return { ...withoutKeys(SOURCES, "queue", "prices"), record: loadRetroRecord(stateDirectory), outcomes: OUTCOMES.map(({ prs: _prs, ...old }) => old) };
}

test("HEY-636: a log written before this change still gives the scorecard", () => {
  const card = present(retroAnswer({ ...oldSources(), scorecardReads: READS }, PERIOD).scorecard, "the scorecard");
  assert.deepEqual(shown(figureOf(card, "successful tickets per day")), [1.5, 3, 2]);
  assert.deepEqual(shown(figureOf(card, "cost per successful ticket")), [16 / 3, 16, 3]);
});

test("HEY-636: the answer and its words for an old log are those of before, with the scorecard added at the end", () => {
  const before = retroAnswer(oldSources(), PERIOD);
  const { scorecard, ...rest } = retroAnswer({ ...oldSources(), scorecardReads: READS }, PERIOD);
  assert.equal(before.scorecard, undefined);
  assert.deepEqual(rest, before);
  const words = retroText({ ...rest, scorecard });
  assert.ok(words.startsWith(`${retroText(before)}\nScorecard (`), words);
  assert.ok(words.includes("\n  cost per successful ticket: at least $5.33 ($16 over 3 successful), was $4"), words);
});

test("HEY-636: the words give each value, its numbers, the period before, what was left out and why a figure is unknown", () => {
  const answer = retroAnswer(SOURCES, PERIOD);
  const words = retroText({ ...answer, scorecard: cardOf() }).split("\n");
  for (const line of [
    "  successful tickets per day: 1 (2 in 2 days), was 0.5, 1 left out: the state of a pull request is not known",
    "  first-pass approval: 50% (1 of 2), was unknown",
    "  cost per successful ticket: at least $8 ($16 over 2 successful), was $4",
    "  review rounds per successful ticket: 2 (4 over 2), was unknown",
    "  time blocked by other agents: 3 h (2 tickets waited), was 0 h",
    "  tickets reopened: 1 (1 of 5), was 0",
    "  rollbacks: unknown: the merged pull requests were not read",
    `Scorecard, ${APP}:`,
  ]) assert.ok(words.includes(line), `${line}\n${words.join("\n")}`);
  assert.equal(words.filter((line) => line.startsWith("  rollbacks:")).length, 1, "a repository lists only figures with a value");
});
