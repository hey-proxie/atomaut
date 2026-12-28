/** module: HEY-466 -- where a reviewer's question stands, from its facts */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { Look } from "../reviewer-port/reviewer-memory-file.types.ts";
import { ANSWERED_WAIT_MS, SESSION_AUTHOR, standingOfQuestion } from "./answered-question.ts";
import type { QuestionFacts, QuestionStanding } from "./answered-question.types.ts";

const NOW = 100 * 60_000;
const FACTS: QuestionFacts = { question: { text: "?", at: 1000 }, look: { at: 500, body: "" }, isAnswerNew: false, isLive: false, isRepeated: false, isRefused: false, finishedAt: undefined, now: NOW };
const decided: Look = { at: 2000, body: "", rereview: { replies: [], decisions: [{ kind: "added", text: "- yes" }] } };
const replied = (author: string): Look => ({ at: 2000, body: "", rereview: { replies: [{ author, url: "", text: "x" }] } });
const awaiting = (answeredAt = NOW): QuestionStanding => ({ state: "awaiting", answeredAt });
const waited = (ago: number): Look => ({ at: 500, body: "", answeredAt: NOW - ago });

const TABLE: readonly [string, Partial<QuestionFacts>, QuestionStanding][] = [
  ["no answer", {}, { state: "owed" }],
  ["no answer, a re-review live", { isLive: true }, { state: "quiet" }],
  ["a new answer", { isAnswerNew: true }, awaiting()],
  ["an answer just short of the wait", { isAnswerNew: true, look: waited(ANSWERED_WAIT_MS - 1) }, awaiting(NOW - ANSWERED_WAIT_MS + 1)],
  ["an answer at the wait", { isAnswerNew: true, look: waited(ANSWERED_WAIT_MS) }, { state: "late", answeredAt: NOW - ANSWERED_WAIT_MS, late: "unstarted" }],
  ["a late answer with a re-review live", { isAnswerNew: true, isLive: true, look: waited(ANSWERED_WAIT_MS) }, awaiting(NOW - ANSWERED_WAIT_MS)],
  ["a round that ended lately", { isAnswerNew: true, look: waited(ANSWERED_WAIT_MS), finishedAt: NOW - 1 }, awaiting(NOW - ANSWERED_WAIT_MS)],
  ["a start a decision summoned", { look: decided }, awaiting()],
  ["a start a session's reply summoned", { look: replied(SESSION_AUTHOR) }, awaiting()],
  ["a start a worker's reply summoned", { look: replied("worker-bot") }, { state: "owed" }],
  ["a start older than the question", { look: decided, question: { text: "?", at: 3000 } }, { state: "owed" }],
  ["a stand-in start newer than the question", { look: { ...decided, startedAt: NOW }, question: { text: "?", at: 3000 } }, awaiting()],
  ["a summoned start past its wait", { look: { ...decided, answeredAt: 0 } }, { state: "late", answeredAt: 0, late: "ended" }],
  ["a summoned start past its wait, with the answer still new", { look: { ...decided, answeredAt: 0 }, isAnswerNew: true }, { state: "late", answeredAt: 0, late: "ended" }],
  ["a summoned start that is newer than the answer was first seen", { look: { ...decided, startedAt: NOW - 1, answeredAt: 0 } }, awaiting(0)],
  ["a start at the very time of the question", { look: decided, question: { text: "?", at: 2000 } }, { state: "owed" }],
  ["a start newer than the question that told nothing of a re-review", { look: { at: 2000, body: "" } }, { state: "owed" }],
  ["a dropped repeat", { look: decided, isAnswerNew: true, isLive: true, isRepeated: true }, { state: "owed" }],
  ["a refused verdict on the answer", { look: decided, isRefused: true }, { state: "quiet" }],
  ["a refused verdict, then a newer answer", { look: decided, isRefused: true, isAnswerNew: true }, awaiting()],
  ["a refused verdict of a start no person summoned", { look: replied("worker-bot"), isRefused: true }, { state: "owed" }],
];

for (const [which, facts, standing] of TABLE) {
  test(`HEY-466: ${which}`, () => { assert.deepEqual(standingOfQuestion({ ...FACTS, ...facts }), standing); });
}
