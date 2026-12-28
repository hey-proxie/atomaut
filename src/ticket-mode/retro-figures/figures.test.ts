/** HEY-440: the figures of `retro`, from recorded runs, waits, send-backs and pull requests, beside the period before. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { present } from "../../lib/present.ts";
import { testEach } from "../../lib/test-each.ts";
import type { MergedPull } from "../../plugins/contracts/code-host-merged-pulls.types.ts";
import type { OutcomeRecord } from "../outcomes/index.types.ts";
import type { SendBack } from "../paperwork/send-backs.types.ts";
import { coverageOf, quantile, retroAnswer } from "./figures.ts";
import type { Duration, QueueRemoval, RetroAnswer, Sources, Tally } from "./figures.types.ts";
import type { RetroEvent } from "./record.types.ts";
import { retroText } from "./text.ts";

const at = (day: number, clock = "00:00"): number => Date.parse(`2026-12-${String(day).padStart(2, "0")}T${clock}:00Z`);
const MINUTE = 60_000;
/** 25 and 26 December, the period before being 23 and 24. */
const PERIOD = { since: at(25), until: at(27) };
const APP = "a11ign/app";
const WEB = "a11ign/web";

const event = (ticket: string, kind: RetroEvent["kind"], more: Partial<RetroEvent> & Pick<RetroEvent, "at">): RetroEvent => ({ ticket, repos: ["app"], kind, ...more });

const pull = (number: number, more: Partial<MergedPull> = {}): MergedPull => ({
  url: `https://github.com/${APP}/pull/${number}`, repository: APP, number, openedAt: "2026-12-25T10:00:00Z", mergedAt: "2026-12-25T11:00:00Z",
  firstReviewAt: "2026-12-25T10:10:00Z", approvedAt: "2026-12-25T10:40:00Z", removals: [], ...more,
});

const outcome = (ticket: string, rounds: OutcomeRecord["rounds"]): OutcomeRecord =>
  ({ v: 1, run: `${ticket}@1`, ticket, at: present(rounds.at(-1), "the last round of the outcome").endedAt, model: "opus", effort: "high", repos: ["app"], labels: [], rounds, final: "ready-pr", needsYou: 0, wallMs: 0, tokens: {} });

const EVENTS: RetroEvent[] = [
  event("T-1", "queued", { at: at(25, "01:00") }), event("T-1", "started", { at: at(25, "01:30") }), event("T-1", "planned", { at: at(25, "01:50") }),
  event("T-1", "wait", { at: at(25, "02:00"), on: "job" }), event("T-1", "wake", { at: at(25, "02:05"), refused: true }), event("T-1", "wake", { at: at(25, "02:15") }),
  event("T-1", "wait", { at: at(25, "03:00"), on: "ticket" }), event("T-1", "resumed", { at: at(25, "03:45") }),
  event("T-2", "started", { at: at(25, "04:00") }),
  event("T-3", "wait", { at: at(25, "05:00"), on: "job" }), event("T-3", "finished", { at: at(25, "06:00") }),
];

const waitDays = { since: "2026-12-20", days: { "2026-12-25": { waits: {
  "T-1>T-9": { key: "T-1", on: "T-9", kind: "files" as const, since: at(25, "01:00"), seen: at(25, "01:10"), merged: false },
  "T-4>T-9": { key: "T-4", on: "T-9", kind: "files" as const, since: at(25, "07:00"), seen: at(25, "09:00"), merged: false },
} } } };

const SOURCES: Sources = {
  record: { begun: at(20), events: [...EVENTS, event("T-1", "files-wait", { at: at(25, "01:00"), holder: "T-9", paths: ["app:src/a.ts"] })] },
  outcomes: [outcome("T-1", [
    { startedAt: at(25, "01:30"), endedAt: at(25, "01:50"), outcome: "planned" },
    { startedAt: at(25, "02:00"), endedAt: at(25, "02:30"), outcome: "ready-pr" },
    { startedAt: at(25, "03:00"), endedAt: at(25, "03:05"), outcome: "reviewed" },
  ]), outcome("T-5", [{ startedAt: null, endedAt: at(25, "08:00"), outcome: "ready-pr" }])],
  sendBacks: [], waitDays, stalls: [], pulls: [{ repository: APP, pulls: [pull(1)] }], removals: [], pullsBeforeRead: true, repositories: [APP, WEB], notRead: [],
};

const answerOf = (more: Partial<Sources> = {}): RetroAnswer => retroAnswer({ ...SOURCES, ...more }, PERIOD);
const figureOf = (answer: RetroAnswer, name: string, repository = APP): Duration | undefined =>
  answer.time.find((each) => each.repository === repository)?.figures.find((figure) => figure.name === name);
const talliesOf = (answer: RetroAnswer, section: Tally["section"]) => answer.tallies.filter((tally) => tally.section === section);

testEach("HEY-440: a time figure of section 1 from recorded runs", [
  { name: "queued, less the time files held it", figure: "queued", minutes: 20, runs: ["T-1"], leftOut: 1 },
  { name: "planning", figure: "planning", minutes: 20, runs: ["T-1"], leftOut: 0 },
  { name: "building, the planning round left out", figure: "building", minutes: 35, runs: ["T-1"], leftOut: 1 },
  { name: "waiting on a job, a refused wake ending nothing", figure: "waiting on a job", minutes: 15, runs: ["T-1"], leftOut: 1 },
  { name: "waiting on a ticket", figure: "waiting on a ticket", minutes: 45, runs: ["T-1"], leftOut: 0 },
  { name: "opened to first review", figure: "opened to first review", minutes: 10, runs: [`${APP}#1`], leftOut: 0 },
  { name: "last approval to merged", figure: "last approval to merged", minutes: 20, runs: [`${APP}#1`], leftOut: 0 },
  { name: "opened to merged", figure: "opened to merged", minutes: 60, runs: [`${APP}#1`], leftOut: 0 },
], ({ figure, minutes, runs, leftOut }) => {
  const found = present(figureOf(answerOf(), figure), "the time figure named in the case");
  assert.deepEqual([found.median, found.count, found.runs, found.leftOut], [minutes * MINUTE, 1, runs, leftOut]);
});

test("HEY-440: waiting on files is the whole wait of each run held", () => {
  const found = present(figureOf(answerOf(), "waiting on files", "(repository not known)"), "the waiting on files figure, repository not known");
  assert.equal(found.median, 120 * MINUTE);
  const appFilesWaitFigure = present(figureOf(answerOf(), "waiting on files"), "the waiting on files figure");
  assert.equal(appFilesWaitFigure.median, 10 * MINUTE);
});

test("HEY-440: a pull request with no review or approval is left out of those figures, and counted as left out", () => {
  const answer = answerOf({ pulls: [{ repository: APP, pulls: [pull(1, { firstReviewAt: null, approvedAt: null })] }] });
  for (const name of ["opened to first review", "last approval to merged"]) assert.deepEqual([present(figureOf(answer, name), "the review or approval wait figure").count, present(figureOf(answer, name), "the review or approval wait figure").leftOut], [0, 1]);
});

test("HEY-440: a run with work in two repositories counts in both, and the answer says how many do", () => {
  const answer = answerOf({ record: { begun: at(20), events: EVENTS.map((each) => ({ ...each, repos: ["app", "web"] })) } });
  assert.equal(present(figureOf(answer, "queued"), "the queued figure of the answer").count, 1);
  assert.equal(present(figureOf(answer, "queued", WEB), "the queued figure for the web repository").count, 1);
  assert.equal(answer.inTwoRepositories, 3);
  assert.match(retroText(answer), /3 runs have work in two repositories/);
});

test("HEY-440: the 9 in 10 value lies between the two nearest samples", () => {
  assert.equal(quantile([10, 20, 30, 40, 50], 0.5), 30);
  assert.equal(quantile([10, 20, 30, 40, 50], 0.9), 46);
  assert.equal(quantile([], 0.5), null);
});

const BEFORE_AND_NOW = [{ repository: APP, pulls: [pull(1), pull(2, { openedAt: "2026-12-23T10:00:00Z", firstReviewAt: null, approvedAt: null, mergedAt: "2026-12-23T10:30:00Z" })] }];

test("HEY-440: a figure shows the period before when that is covered, and says so when it is not", () => {
  const openedToMergedFigure = present(figureOf(answerOf({ pulls: BEFORE_AND_NOW }), "opened to merged"), "the opened-to-merged figure over both periods");
  assert.deepEqual(openedToMergedFigure.before, { median: 30 * MINUTE, p9: 30 * MINUTE, count: 1 });
  const uncovered = answerOf({ pulls: BEFORE_AND_NOW, pullsBeforeRead: false, record: { begun: at(25, "12:00"), events: EVENTS } });
  assert.equal(present(figureOf(uncovered, "opened to merged"), "the opened-to-merged figure of the uncovered answer").before, null);
  assert.equal(present(figureOf(uncovered, "queued"), "the queued figure of the uncovered answer").before, null);
  assert.match(retroText(uncovered), /covers only from 2026-12-25; no earlier period to compare/);
});

test("HEY-440: a source that covers the period and not all of the one before says so, and one that covers both says nothing", () => {
  const part = retroText(answerOf({ record: { begun: at(24), events: EVENTS } }));
  assert.match(part, /stopped commands: is covered; no earlier period to compare/);
  const whole = answerOf({ record: { begun: at(20), events: EVENTS } });
  assert.doesNotMatch(retroText(whole), /stopped commands:/);
  assert.deepEqual([whole.isWhole, answerOf({ notRead: ["stalls: not read"] }).isWhole], [true, false]);
});

test("HEY-440: each source says from when it holds records", () => {
  const coverage = coverageOf({ ...SOURCES, record: null, waitDays: null, sendBacks: [] }, PERIOD);
  assert.deepEqual([coverage.record, coverage.waitDays, coverage.sendBacks], [null, null, null]);
});

const removal = (number: number, reason: string, more: Partial<QueueRemoval> = {}): QueueRemoval => ({ url: `https://github.com/${APP}/pull/${number}`, at: at(25, "12:00"), reason, test: null, ...more });

test("HEY-440: removals are counted by reason, a test two removals name has its own line, one named once has none", () => {
  const answer = answerOf({ removals: [removal(1, "failed_checks", { test: "adds two" }), removal(2, "failed_checks", { test: "adds two" }), removal(3, "failed_checks", { test: "once" }), removal(4, "manual"), removal(5, "failed_checks")] });
  assert.deepEqual(talliesOf(answer, "queue").map(({ name, count }) => [name, count]), [["failed_checks", 4], ["manual", 1]]);
  assert.deepEqual(talliesOf(answer, "test").map(({ name, count, runs }) => [name, count, runs.length]), [["adds two", 2, 2], ["test not read", 1, 1]]);
});

const sendBack = (number: number, kind: "code" | "paperwork" | "held", more: Partial<SendBack> = {}): SendBack => ({ at: at(25), url: `https://github.com/${APP}/pull/${number}`, head: "h", kind, ...more });

test("HEY-440: send-backs are counted by kind and reason, a record with no reason as not said, a held head on a line of its own", () => {
  const sendBacks = [sendBack(1, "code", { reason: "untested" }), sendBack(2, "code"), sendBack(3, "held"), sendBack(4, "paperwork", { reason: "paperwork", at: at(23) })];
  const answer = answerOf({ sendBacks });
  assert.deepEqual(talliesOf(answer, "sent-back").map(({ name, count }) => [name, count]), [["code", 2]]);
  assert.deepEqual(talliesOf(answer, "reason").map(({ name }) => name), ["not said", "untested"]);
  assert.deepEqual(talliesOf(answer, "held").map(({ count }) => count), [1]);
});

test("HEY-440: warnings are counted by kind, the stalls from the span records, and files by the hours waited, one with no record under its holder", () => {
  const events = [...present(SOURCES.record, "the record source of the fixtures").events, event("T-1", "disk-search", { at: at(25) }), event("T-1", "held-prompt", { at: at(25) }), event("T-2", "command-stopped", { at: at(25) })];
  const stalls = [{ since: at(20), covered: [], open: { o: { id: "stall-2", label: "l", since: at(26), seen: at(26) } }, spans: [{ id: "stall-1", label: "l", since: at(25), until: at(25, "01:00") }] }];
  const answer = answerOf({ record: { begun: at(20), events }, stalls });
  assert.deepEqual(talliesOf(answer, "warning").map(({ name, count }) => [name, count]).toSorted((one, two) => String(one[0]).localeCompare(String(two[0]))), [["command stopped", 1], ["disk search", 1], ["held prompt", 1], ["stall", 2]]);
  assert.deepEqual(talliesOf(answer, "file").map(({ name, hours, runs }) => [name, hours, runs]), [["file not recorded (held by T-9)", 2, ["T-4"]], ["app:src/a.ts", 1 / 6, ["T-1"]]]);
});

test("HEY-440: every figure and count with a number has the runs behind it", () => {
  const answer = answerOf({ sendBacks: [sendBack(1, "code")], removals: [removal(1, "manual")], record: { begun: at(20), events: [...present(SOURCES.record, "the record source of the fixtures").events, event("T-1", "disk-search", { at: at(25) })] } });
  const figures = answer.time.flatMap((each) => each.figures).filter(({ count }) => count > 0);
  assert.ok(figures.length >= 9 && answer.tallies.length >= 5);
  for (const figure of figures) assert.ok(figure.runs.length > 0, figure.name);
  for (const tally of answer.tallies) assert.ok(tally.runs.length > 0, tally.name);
});

test("HEY-440: the words name five runs of a line, and all with detail", () => {
  const sendBacks = Array.from({ length: 7 }, (_, index) => sendBack(index + 1, "code"));
  const answer = answerOf({ sendBacks, notRead: ["a11ign/web: not read"] });
  assert.match(retroText(answer), /code: 7 \(was 0\) \[a11ign\/app#1, .*a11ign\/app#5, \+2\]/);
  assert.match(retroText(answer, { runs: Infinity }), /a11ign\/app#7\]/);
  assert.match(retroText(answer), /Note: a11ign\/web: not read/);
});
