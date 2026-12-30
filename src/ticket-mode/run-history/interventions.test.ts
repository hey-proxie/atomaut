import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import { personsDecisionLanded } from "../auto-answers/person-decision.ts";
import { decisionVerdictNote } from "../decisions/decision-verdict.ts";
import { countFix, countNeedsYou, dayOf, DAYS_KEPT, interventionsView } from "../queue/interventions.ts";
import { enqueue, type Queue } from "../queue/queue-entries-and-outcomes.ts";
import { finish, markRunning, markStarting, observe } from "../queue/queue-transitions.ts";
import { recordDecisionVerdict } from "../queue/review/queue-decision-verdict.ts";
import { logEvent } from "../queue/run-log.ts";
import { logAnswered, recordAutoAnswer } from "../queue/ticket-reads/queue-answer.ts";
import { emptyQueue, loadQueue, saveQueue } from "../queue-store/queue.ts";
import { isPassedOn } from "../remote-access/remote-proxy.ts";

const DAY = 86_400_000;
const NOON = Date.UTC(2026, 9, 26, 12);
const ticket = (key: string) => ({ key, title: key, description: "", url: `https://linear.app/x/${key}`, branch: key.toLowerCase(), status: "Backlog", statusOrder: 0, team: "NBF", project: null, priority: 0 }) as Ticket;
const running = (key: string): Queue => {
  const queued = enqueue(emptyQueue(1), [ticket(key)], { choice: { model: "opus", effort: "high" }, now: 1 });
  const starting = markStarting(queued, key, { now: 2, worker: { instance: "agents", host: "agents-host" } });
  return markRunning(starting, key, { workspace: "w1", pane: "w1:p1" });
};

test("A11-257: a needs-you event adds one to its UTC day, and a day is the UTC day whatever the hour", () => {
  const late = Date.UTC(2026, 9, 26, 23, 59, 59);
  let queue = logEvent(emptyQueue(1), "A", { at: NOON, body: { kind: "needs-you", reason: "post it?" } });
  queue = logEvent(queue, "B", { at: late, body: { kind: "needs-you", reason: "pay it?" } });
  queue = logEvent(queue, "C", { at: late + 1000, body: { kind: "needs-you", reason: "next day" } });
  assert.deepEqual(queue.interventions, { "2026-10-26": { needsYou: 2, fixes: 0 }, "2026-10-27": { needsYou: 1, fixes: 0 } });
});

test("A11-257: every other event adds nothing", () => {
  const queue = logEvent(logEvent(emptyQueue(1), "A", { at: NOON, body: { kind: "answered", by: "respond" } }), "A", { at: NOON, body: { kind: "dismissed" } });
  assert.equal(queue.interventions, undefined);
});

test("A11-257: a fix adds one to its day, beside the Needs-you cards of that day", () => {
  const queue = countFix(logEvent(emptyQueue(1), "A", { at: NOON, body: { kind: "needs-you", reason: "post it?" } }), NOON + 1000);
  assert.deepEqual(queue.interventions, { "2026-10-26": { needsYou: 1, fixes: 1 } });
});

test("A11-257: days older than 30 are dropped, and the 30th is kept", () => {
  let queue = countFix(emptyQueue(1), NOON - DAYS_KEPT * DAY);
  queue = countFix(queue, NOON - (DAYS_KEPT - 1) * DAY);
  assert.deepEqual(Object.keys(queue.interventions ?? {}).length, 2);
  queue = countNeedsYou(queue, NOON);
  assert.deepEqual(Object.keys(queue.interventions ?? {}), [dayOf(NOON - (DAYS_KEPT - 1) * DAY), dayOf(NOON)], "the day 30 days back is gone, the one 29 days back stays");
});

test("A11-257: the same event logged again is not counted twice", () => {
  const event = { kind: "needs-you", reason: "post it?" } as const;
  const once = logEvent(emptyQueue(1), "A", { at: NOON, body: event });
  const twice = logEvent(once, "A", { at: NOON, body: event });
  assert.deepEqual(twice.interventions, once.interventions);
  assert.deepEqual(logEvent(once, "A", { at: NOON + 1, body: event }).interventions, { "2026-10-26": { needsYou: 2, fixes: 0 } }, "the same words a moment later are another card");
});

test("A11-257: a run that goes to Needs you through the queue's own transitions is counted once however many times the same event is applied", () => {
  let queue = observe(running("A"), "A", { status: "blocked", prompt: "Allow this command?", now: NOON });
  queue = observe(queue, "A", { status: "blocked", prompt: "Allow this command?", now: NOON + 1 });
  assert.deepEqual(queue.interventions, { "2026-10-26": { needsYou: 1, fixes: 0 } });
  const ended = finish(running("B"), "B", { outcome: { kind: "needs-human", reason: "post the note?", escalation: "outward" }, now: NOON });
  assert.deepEqual(ended.interventions, { "2026-10-26": { needsYou: 1, fixes: 0 } });
  assert.deepEqual(finish(ended, "B", { outcome: { kind: "needs-human", reason: "post the note?", escalation: "outward" }, now: NOON + 5 }).interventions, ended.interventions, "finishing on the same outcome is one ending");
});

test("A11-257: the view is the last 7 days, oldest first, a day with none shown as 0, and today's total", () => {
  let queue = countNeedsYou(countNeedsYou(emptyQueue(1), NOON), NOON);
  queue = countFix(queue, NOON);
  queue = countNeedsYou(queue, NOON - 6 * DAY);
  queue = countNeedsYou(queue, NOON - 7 * DAY);
  const view = interventionsView(queue, NOON);
  assert.equal(view.days.length, 7);
  assert.deepEqual(view.days.map(({ date }) => date), ["2026-10-20", "2026-10-21", "2026-10-22", "2026-10-23", "2026-10-24", "2026-10-25", "2026-10-26"]);
  assert.deepEqual(view.days.map(({ total }) => total), [1, 0, 0, 0, 0, 0, 3], "the day 7 days back is not in the view");
  assert.deepEqual(view.days.at(-1), { date: "2026-10-26", needsYou: 2, fixes: 1, total: 3, standoffs: 0, autoAnswers: 0, personAnswers: 0 });
  assert.equal(view.today, 3);
  assert.deepEqual(interventionsView(emptyQueue(1), NOON).days.map(({ total }) => total), [0, 0, 0, 0, 0, 0, 0]);
});

test("A11-257: the tally lasts across a restart with the queue's file", () => {
  const path = join(temporaryDirectory("interventions-"), "queue.json");
  const needsYou = countNeedsYou(emptyQueue(1), NOON);
  saveQueue(path, countFix(needsYou, NOON));
  assert.deepEqual(loadQueue(path, 1).interventions, { "2026-10-26": { needsYou: 1, fixes: 1 } });
  saveQueue(path, emptyQueue(1));
  assert.equal(loadQueue(path, 1).interventions, undefined);
});

test("A11-257: the page's proxy passes on the read of the health number, and not the write a chairman session makes straight to the instance", () => {
  assert.equal(isPassedOn("GET", "/api/interventions"), true);
  assert.equal(isPassedOn("POST", "/api/interventions"), false);
});

test("A11-300: the page's proxy passes on the read of the flaky tests, and not a write", () => {
  assert.equal(isPassedOn("GET", "/api/flakes"), true);
  assert.equal(isPassedOn("POST", "/api/flakes"), false);
});

test("A11-435: the page's proxy passes on the read of the suggested model and effort, and not a write", () => {
  assert.equal(isPassedOn("GET", "/api/suggestion"), true);
  assert.equal(isPassedOn("POST", "/api/suggestion"), false);
});

test("A11-257: an event with no valid time counts nothing and logging it does not throw", () => {
  const queue = logEvent(emptyQueue(1), "A", { at: NaN, body: { kind: "needs-you", reason: "post it?" } });
  assert.equal(queue.interventions, undefined);
  assert.equal(countFix(emptyQueue(1), Infinity).interventions, undefined);
});

test("A11-438: a week with 12 automatic answers and 5 answers from people reads the two counts apart, and neither as a person-intervention", () => {
  let queue = emptyQueue(1);
  for (let at = 0; at < 12; at++) queue = logEvent(queue, `A${at}`, { at: NOON - (at % 7) * DAY, body: { kind: "auto-answered", answer: "agent-org", confidence: 0.95, sources: ["the parent ticket A11-1"] } });
  for (let at = 0; at < 5; at++) queue = logEvent(queue, `P${at}`, { at: NOON - (at % 7) * DAY, body: { kind: "answered", by: "answer" } });
  queue = logEvent(queue, "R", { at: NOON, body: { kind: "answered", by: "respond" } });
  const days = interventionsView(queue, NOON).days;
  assert.deepEqual({ auto: days.reduce((sum, day) => sum + day.autoAnswers, 0), person: days.reduce((sum, day) => sum + day.personAnswers, 0), total: days.reduce((sum, day) => sum + day.total, 0) }, { auto: 12, person: 5, total: 0 },
    "only the answer route's answers are a person's answers; neither kind is an intervention");
});

const ASK_NOTE = decisionVerdictNote("https://github.com/o/r/pull/1", "abcdef12", "needs a decision");

const decided = (entries: number): string => `## Decisions (Dana, 2026-10-27)\n\n${"* **Decision:** yes.\n".repeat(entries)}`;

/** A reviewer asks on run A of `queue`, and a person's decision lands on it: the `turn`th of the test. */
function askedAndDecided(queue: Queue, turn: number): Queue {
  const at = NOON + DAY + turn * 10;
  const asked = recordDecisionVerdict(queue, { key: "A", note: `${ASK_NOTE}${turn}`, now: at });
  return personsDecisionLanded(asked, "A", { before: decided(turn), after: decided(turn + 1), now: at + 1 });
}

test("HEY-52: a week of 12 automatic answers, to runs and to reviewers, and 5 of a person's over both kinds reads as 12 and 5", () => {
  const answered = { question: "q", answer: "a", confidence: 0.95, sources: [] };
  let queue = running("A");
  for (let day = 0; day < 12; day++) queue = recordAutoAnswer(queue, "A", { ...answered, at: NOON + (day % 7) * DAY, ...(day % 2 !== 0 && { pull: { url: "u", head: "h" } }) });
  for (let turn = 0; turn < 3; turn++) queue = logAnswered(queue, "A", NOON + turn);
  queue = finish(queue, "A", { outcome: { kind: "ready-pr", prs: [{ repo: "o/r", url: "https://github.com/o/r/pull/1" }] }, now: NOON });
  for (let turn = 0; turn < 2; turn++) queue = askedAndDecided(queue, turn);
  const { days } = interventionsView(queue, NOON + 6 * DAY);
  assert.equal(days.reduce((sum, day) => sum + day.autoAnswers, 0), 12);
  assert.equal(days.reduce((sum, day) => sum + day.personAnswers, 0), 5);
});

test("HEY-52: the board's own automatic entry landing on a run that asks counts as nobody's answer", () => {
  let queue = finish(running("A"), "A", { outcome: { kind: "ready-pr", prs: [{ repo: "o/r", url: "https://github.com/o/r/pull/1" }] }, now: NOON });
  queue = recordDecisionVerdict(queue, { key: "A", note: ASK_NOTE, now: NOON });
  queue = personsDecisionLanded(queue, "A", { before: "", after: "## Decisions (automatic answer, 2026-10-27)\n\n* **Decision:** yes.\n", now: NOON + 1 });
  assert.equal(interventionsView(queue, NOON).days.at(-1)?.personAnswers, 0);
});

test("HEY-52: a run whose copy of its ticket has no description tells nothing about a person's decision", () => {
  const queue = running("A");
  assert.equal(personsDecisionLanded(queue, "A", { before: undefined, after: decided(1), now: NOON }), queue);
});

test("HEY-52: a decision already seen does not answer a later ask", () => {
  let queue = finish(running("A"), "A", { outcome: { kind: "ready-pr", prs: [{ repo: "o/r", url: "https://github.com/o/r/pull/1" }] }, now: NOON });
  queue = askedAndDecided(queue, 0);
  queue = recordDecisionVerdict(queue, { key: "A", note: `${ASK_NOTE}again`, now: NOON + DAY + 100 });
  queue = personsDecisionLanded(queue, "A", { before: decided(0), after: decided(1), now: NOON + DAY + 101 });
  assert.equal(interventionsView(queue, NOON + DAY).days.at(-1)?.personAnswers, 1);
});
