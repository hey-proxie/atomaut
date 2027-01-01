/**
 * HEY-636: what the scorecard says of the people tickets needed, over two tickets answered in one sitting, a reply after a night and the same question asked twice. Every total is worked out by hand.
 *
 * 25 and 26 December are the period. T-1 and T-2 are answered within minutes of each other, T-3 the morning after it asked, T-4 asks what T-1 asked, and T-5 needs nobody: its retry and round are the board's.
 * The acts at 10:00, 10:05 and 10:08 are one sitting of 2 + 8 = 10 minutes and the retry at 08:00 the next day is 2 more: 12 over 4 successes. T-1 waits 1 h for its reply, T-2 35 min and T-3 15 h; T-4's card has none.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { testEach } from "../../lib/test-each.ts";
import type { OutcomeRecord } from "../outcomes/index.types.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { RetroEvent } from "../retro-figures/record.types.ts";
import { activeMs, isPersonAct } from "./human-time.ts";
import { scorecardOf } from "./scorecard.ts";
import type { Scorecard, ScorecardFigure, ScorecardSources } from "./scorecard.types.ts";
import { scorecardLines } from "./text.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const at = (day: number, clock = "00:00"): number => Date.parse(`2026-12-${day}T${clock}:00Z`);
const PERIOD = { since: at(25), until: at(27) };
const APP = "a11ign/app";

const event = (ticket: string, kind: RetroEvent["kind"], more: Partial<RetroEvent> & Pick<RetroEvent, "at">): RetroEvent => ({ ticket, repos: ["app"], kind, ...more });
const started = (ticket: string, time: number): RetroEvent => event(ticket, "started", { at: time });
const card = (ticket: string, time: number, fingerprint?: string): RetroEvent => event(ticket, "needs-you", { at: time, ...(fingerprint !== undefined && { fingerprint }) });
const merged = (ticket: string, time: number): RetroEvent => event(ticket, "merged", { at: time, url: `https://github.com/${APP}/pull/${ticket.slice(2)}` });

const EVENTS: RetroEvent[] = [
  started("T-1", at(25, "08:00")), card("T-1", at(25, "09:00"), "same"), event("T-1", "answered", { at: at(25, "10:00") }), merged("T-1", at(25, "11:00")),
  started("T-2", at(25, "08:00")), card("T-2", at(25, "09:30")), event("T-2", "pane-input", { at: at(25, "10:05") }), event("T-2", "round", { at: at(25, "10:08"), by: "person" }), merged("T-2", at(25, "11:00")),
  started("T-3", at(25, "15:00")), card("T-3", at(25, "17:00"), "other"), event("T-3", "requeued", { at: at(26, "08:00"), why: "retry" }), merged("T-3", at(26, "09:00")),
  started("T-4", at(26, "12:00")), card("T-4", at(26, "13:00"), "same"),
  started("T-5", at(26, "14:00")), event("T-5", "requeued", { at: at(26, "14:30"), why: "retry", by: "board" }), event("T-5", "round", { at: at(26, "14:40") }), merged("T-5", at(26, "15:00")),
];

const QUEUE: Queue = { entries: [], max: 1, paused: false };

const sourcesOf = (events: RetroEvent[], personSince: number | null = at(20)): ScorecardSources => ({
  record: { begun: at(20), events, ...(personSince !== null && { personSince }) }, outcomes: [], sendBacks: [], waitDays: { since: "2026-12-20", days: {} }, stalls: [], pulls: [], removals: [], pullsBeforeRead: true,
  repositories: [APP], notRead: [], queue: QUEUE, prices: [],
});

const cardOf = (events = EVENTS, personSince: number | null = at(20)): Scorecard => {
  const sources = sourcesOf(events, personSince);
  return scorecardOf(sources, PERIOD);
};
const figureOf = (scorecard: Scorecard, name: string): ScorecardFigure => present(scorecard.figures.find((figure) => figure.name === name), name);
const shown = ({ value, numerator, denominator }: Pick<ScorecardFigure, "value" | "numerator" | "denominator">) => [value, numerator, denominator];
const byName = (one: string, two: string): number => one.localeCompare(two);

testEach("HEY-636: a total of what tickets needed of people, worked out by hand", [
  { name: "completed without a person", expected: [0.25, 1, 4], tickets: ["T-5"] },
  { name: "active human minutes per successful ticket", expected: [3, 12, 4], tickets: ["T-1", "T-2", "T-3"] },
  { name: "time waiting for a reply", expected: [16 * HOUR + 35 * MINUTE, 16 * HOUR + 35 * MINUTE, 3], tickets: ["T-1", "T-2", "T-3"] },
  { name: "repeated escalations", expected: [1, 1, 3], tickets: ["T-4"] },
], ({ name, expected, tickets }) => {
  const figure = figureOf(cardOf(), name);
  assert.deepEqual([shown(figure), figure.tickets.toSorted(byName)], [expected, tickets]);
});

test("HEY-636: a card with no reply and one that names no item are left out and counted", () => {
  assert.deepEqual(figureOf(cardOf(), "time waiting for a reply").leftOut, [{ why: "waits with no reply on record", count: 1 }]);
  assert.deepEqual(figureOf(cardOf(), "repeated escalations").leftOut, [{ why: "names no item of the escalation list", count: 1 }]);
});

testEach("HEY-636: when a question counts as asked again", [
  { name: "in another repository", first: { repos: ["web"] }, days: 0, repeats: 0 },
  { name: "30 days before", first: {}, days: 30, repeats: 1 },
  { name: "more than 30 days before", first: {}, days: 31, repeats: 0 },
], ({ first, days, repeats }) => {
  const asked = at(26, "13:00");
  const before = asked - days * 24 * HOUR - (days === 0 ? MINUTE : 0);
  const events = [{ ...card("T-8", before, "same"), ...first }, card("T-9", asked, "same")];
  assert.equal(figureOf(cardOf(events), "repeated escalations").value, repeats);
});

test("HEY-636: one card of a batch's tickets is one escalation", () => {
  const time = at(25, "09:00");
  const scorecard = cardOf([card("T-1", time, "same"), card("T-2", time, "same")]);
  const figure = figureOf(scorecard, "repeated escalations");
  assert.deepEqual(shown(figure), [0, 0, 1]);
});

test("HEY-636: overlapping cards of one ticket are one wait, cut to the period", () => {
  const events = [card("T-1", at(24, "23:00")), card("T-1", at(25, "00:30")), event("T-1", "auto-answered", { at: at(25, "01:00") }), card("T-1", at(25, "02:00")), event("T-1", "resumed", { at: at(25, "03:00") })];
  const scorecard = cardOf(events);
  assert.equal(figureOf(scorecard, "time waiting for a reply").value, 2 * HOUR);
});

testEach("HEY-636: what is a person's act", [
  { name: "an answer", more: { kind: "answered" }, is: true },
  { name: "typing into a pane", more: { kind: "pane-input" }, is: true },
  { name: "a round their word queued", more: { kind: "round", by: "person" }, is: true },
  { name: "a round the board queued", more: { kind: "round" }, is: false },
  { name: "their retry", more: { kind: "requeued", why: "retry" }, is: true },
  { name: "the board's retry", more: { kind: "requeued", why: "retry", by: "board" }, is: false },
  { name: "the operator run's answer", more: { kind: "answered", by: "board" }, is: false },
  { name: "a next step", more: { kind: "requeued", why: "next-step" }, is: false },
  { name: "the answerer's answer", more: { kind: "auto-answered" }, is: false },
], ({ more, is }) => {
  assert.equal(isPersonAct({ ...event("T-1", "queued", { at: 0 }), ...more } as RetroEvent), is);
});

testEach("HEY-636: acts at most 10 minutes apart are one stretch, counted from 2 minutes before its first", [
  { name: "no act", acts: [], minutes: 0 },
  { name: "one act", acts: [0], minutes: 2 },
  { name: "10 minutes apart", acts: [10, 0], minutes: 12 },
  { name: "11 minutes apart", acts: [0, 11], minutes: 4 },
], ({ acts, minutes }) => {
  assert.equal(activeMs(acts.map((minute) => minute * MINUTE)), minutes * MINUTE);
});

test("HEY-636: a record that began keeping what a person did during the period leaves older successes out and gives floors", () => {
  const scorecard = cardOf(EVENTS, at(25, "12:00"));
  const alone = figureOf(scorecard, "completed without a person");
  assert.deepEqual([shown(alone), alone.leftOut, alone.before], [[0.5, 1, 2], [{ why: "started before the board kept what a person did", count: 2 }], null]);
  const minutes = figureOf(scorecard, "active human minutes per successful ticket");
  assert.deepEqual([shown(minutes), minutes.atLeast], [[0.5, 2, 4], true]);
  assert.equal(scorecard.coverage.personEvents, "2026-12-25T12:00:00.000Z");
});

testEach("HEY-636: with nothing kept of what a person did in the period, the figures of people read unknown", [
  { name: "never kept", since: null },
  { name: "kept from the period's end", since: at(27) },
], ({ since }) => {
  const scorecard = scorecardOf(sourcesOf(EVENTS, since), PERIOD);
  for (const name of ["completed without a person", "active human minutes per successful ticket", "time waiting for a reply", "repeated escalations"]) {
    const figure = figureOf(scorecard, name);
    assert.deepEqual([shown(figure), figure.before, typeof figure.unknown], [[null, null, null], null, "string"], name);
  }
});

test("HEY-636: repeated escalations are a floor where the record does not reach 30 days before the period", () => {
  assert.equal(figureOf(cardOf(), "repeated escalations").atLeast, true);
  const { before } = figureOf(cardOf(), "repeated escalations");
  assert.equal(present(before, "the period before").atLeast, true);
});

test("HEY-636: the words call the minutes an estimate and say how it is made", () => {
  const words = scorecardLines(cardOf()).join("\n");
  assert.ok(words.includes("active human minutes per successful ticket: 3 min (12 min over 4), an estimate from acts on the board: those at most 10 min apart are one stretch, counted from 2 min before its first"), words);
});

test("HEY-636: a merge leaves a card with no reply, however long until the ticket is queued again, and a card still unanswered from before the period is counted as left out", () => {
  const merge = [card("T-1", at(25, "09:00")), merged("T-1", at(25, "10:00")), event("T-1", "queued", { at: at(26, "10:00") })];
  const scorecard = cardOf(merge);
  const waiting = figureOf(scorecard, "time waiting for a reply");
  assert.deepEqual([waiting.value, waiting.leftOut], [0, [{ why: "waits with no reply on record", count: 1 }]]);
  const open = cardOf([card("T-2", at(23, "09:00"))]);
  assert.deepEqual(figureOf(open, "time waiting for a reply").leftOut, [{ why: "waits with no reply on record", count: 1 }]);
});

test("HEY-636: a batch's card is asked in every repository of its tickets", () => {
  const time = at(25, "09:00");
  const batch = [card("T-1", time, "same"), { ...card("T-2", time, "same"), repos: ["web"] }];
  const scorecard = cardOf([...batch, card("T-9", at(26, "09:00"), "same")]);
  assert.equal(figureOf(scorecard, "repeated escalations").value, 1);
});

testEach("HEY-636: a card asked about a success is not without a person, whoever answered it", [
  { name: "the answerer", events: [started("T-1", at(25, "08:00")), card("T-1", at(25, "09:00")), event("T-1", "auto-answered", { at: at(25, "09:01") }), merged("T-1", at(25, "11:00"))], expected: [0, 0, 1] },
  { name: "nobody asked", events: [started("T-1", at(25, "08:00")), merged("T-1", at(25, "11:00"))], expected: [1, 1, 1] },
], ({ events, expected }) => {
  const figure = figureOf(cardOf(events), "completed without a person");
  assert.deepEqual(shown(figure), expected);
});

testEach("HEY-636: why no share of successes without a person can be given", [
  { name: "no success", events: [started("T-1", at(25, "08:00"))], why: /no successful ticket in the period/ },
  { name: "none covered", events: [started("T-1", at(25, "08:00")), merged("T-1", at(25, "11:00"))], why: /started after the board began/ },
], ({ events, why }) => {
  const { unknown } = figureOf(cardOf(events, at(25, "09:00")), "completed without a person");
  assert.match(String(unknown), why);
});

testEach("HEY-636: a ticket known by its run record alone is covered by when its first round began, or ended where that is not known", [
  { name: "began before the board kept acts", startedAt: at(25, "08:00"), endedAt: at(25, "10:00"), covered: 0 },
  { name: "began after", startedAt: at(25, "09:30"), endedAt: at(25, "10:00"), covered: 1 },
  { name: "no beginning on record", startedAt: null, endedAt: at(25, "10:00"), covered: 1 },
], ({ startedAt, endedAt, covered }) => {
  const url = "https://github.com/a11ign/app/pull/1";
  const record = { v: 1, run: "T-1@1", ticket: "T-1", at: endedAt, model: "m", effort: "high", repos: ["app"], labels: [], prs: [url], rounds: [{ startedAt, endedAt, outcome: "ready-pr" }], final: "ready-pr", needsYou: 0, wallMs: 0, tokens: {} } as unknown as OutcomeRecord;
  const sources = { ...sourcesOf([merged("T-1", at(25, "11:00"))], at(25, "09:00")), outcomes: [record] };
  const scorecard = scorecardOf(sources, PERIOD);
  assert.equal(figureOf(scorecard, "completed without a person").denominator, covered);
});

testEach("HEY-636: what ends no wait for a reply, and what ends one", [
  { name: "a wake is not a reply", between: "wake", waited: 2 * HOUR },
  { name: "a resume is", between: "resumed", waited: HOUR },
] as const, ({ between, waited }) => {
  const events = [card("T-1", at(25, "09:00")), event("T-1", between, { at: at(25, "10:00") }), event("T-1", "answered", { at: at(25, "11:00") })];
  assert.equal(figureOf(cardOf(events), "time waiting for a reply").value, waited);
});

test("HEY-636: a card raised after the period is not one it left out", () => {
  const scorecard = cardOf([card("T-1", at(28, "09:00"))]);
  assert.deepEqual(figureOf(scorecard, "time waiting for a reply").leftOut, []);
});

test("HEY-636: repeated escalations are whole where the record reaches 30 days before the period", () => {
  const kept = at(27) - 35 * 24 * HOUR;
  const sources = { ...sourcesOf(EVENTS, kept), record: { begun: kept, events: EVENTS, personSince: kept } };
  const scorecard = scorecardOf(sources, PERIOD);
  assert.equal(figureOf(scorecard, "repeated escalations").atLeast, undefined);
});

test("HEY-636: minutes are withheld where the code host gave no merge and the record does not reach back over the period", () => {
  const sources = { ...sourcesOf(EVENTS, at(25, "12:00")), record: { begun: at(25, "12:00"), events: EVENTS, personSince: at(25, "12:00") }, pullsBeforeRead: false, notRead: ["pulls"] };
  const scorecard = scorecardOf(sources, PERIOD);
  assert.equal(figureOf(scorecard, "active human minutes per successful ticket").value, null);
});
