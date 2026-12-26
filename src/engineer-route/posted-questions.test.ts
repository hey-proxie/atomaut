import assert from "node:assert/strict";
import { test } from "node:test";
import { MECHANICAL_DATA, DEBUGGING_DATA, routeEngineer, SCORE_LEVEL_DATA, SUBSYSTEMS_DATA, type RouteRow } from "../routes/engineer-route-program.ts";
import { JEV, ON, SECRET_BODY_TEXT, bodyOf, rig, rowOf, violation } from "./engineer-route-fixture.ts";
import type { PostedQuestions, ScoreExampleData, ScoreLevelData, SentOption, SentQuestion, SentQuestionsBody, SentRequest } from "./posted-questions.types.ts";

const ROW_REF = /^(a11ign|agent-org)#\d+$/;
/** What an example says it merged: `git diff --numstat` of the merge less its acceptance and changeset files, or that there was no diff of its own. */
const MERGED = /^(\d+ files?, \+\d+ -\d+|no diff of its own: .+)$/;

async function postedQuestions(row: RouteRow = rowOf()): Promise<PostedQuestions> {
  const rigged = rig({ triage: JEV, switches: ON, validates: true });
  await routeEngineer(row, rigged.deps);
  assert.equal(rigged.calls(), 1);
  assert.equal(violation(rigged.sent[0]), null, "the API would take this request");
  return { questions: (rigged.sent[0] as SentQuestionsBody).questions, sent: rigged.sent[0] };
}

/**
 * One score level as it is posted: its summary, signals and examples, in the position it is scored at.
 * @param levels the posted levels, in order
 * @param levelIndex the level's zero-based position
 * @param level the level as the data has it
 */
function assertScoreLevel(levels: Record<string, unknown>[], levelIndex: number, level: ScoreLevelData): void {
  const at = `level ${levelIndex + 1}`;
  assert.ok(level.summary !== "" && level.signals.length >= 2 && level.examples.length >= 2, `${at} has a summary, signals and examples`);
  assert.deepEqual(Object.keys(levels[levelIndex]), ["summary", "signals", "examples"], `${at} is structure, not a sentence`);
  assert.equal(levels[levelIndex].summary, level.summary, `${at} is where its position says`);
  assert.deepEqual(levels[levelIndex].signals, level.signals);
  assert.equal((levels[levelIndex].examples as string[]).length, level.examples.length);
  for (const [exampleIndex, example] of level.examples.entries()) assertExample(levels[levelIndex].examples as string[], exampleIndex, example);
}

/**
 * One posted example: a row of ours, the size of the merge that settled it, and what it changed.
 * @param sent the posted examples of the level, in order
 * @param exampleIndex the example's zero-based position
 * @param example the example as the data has it
 */
function assertExample(sent: string[], exampleIndex: number, example: ScoreExampleData): void {
  assert.match(example.row, ROW_REF);
  assert.match(example.merged, MERGED, `${example.row} says how big the merge that settled it was`);
  assert.ok(example.what !== "" && sent[exampleIndex].startsWith(`${example.row}: ${example.what}`), `${example.row} is sent, with what it changed`);
}

test("every score level is POSTED as an object -- a summary, its signals and examples -- the five in the order scored, and every example names a row of ours with what merged (#4752)", async () => {
  assert.equal(SCORE_LEVEL_DATA.length, 5);
  const { questions } = await postedQuestions();
  const levels: Record<string, unknown>[] = questions.score.criteria;
  assert.equal(levels.length, 5);
  for (const [levelIndex, level] of SCORE_LEVEL_DATA.entries()) assertScoreLevel(levels, levelIndex, level);
});

test("each choice is POSTED as options keyed yes and no, every option an object of `what`, `not_for` and examples, and no row is the example of both answers (#4752)", async () => {
  const { questions } = await postedQuestions();
  const data = { mechanical: MECHANICAL_DATA, subsystems: SUBSYSTEMS_DATA, debugging: DEBUGGING_DATA };
  for (const [name, options] of Object.entries(data)) {
    assertChoicePosted(questions, name, options);
  }
});

const assertChoicePosted = (questions: Record<string, SentQuestion>, name: string, options: typeof MECHANICAL_DATA) => {
  assert.deepEqual(Object.keys(questions[name].criteria), ["yes", "no"], `${name}: the answer words are what \`decide\` checks a choice against`);
  for (const answer of ["yes", "no"] as const) {
    assertOptionPosted(options[answer], questions[name].criteria[answer], `${name}.${answer}`);
  }
  const yes = new Set(options.yes.examples.map((example) => example.row));
  assert.deepEqual(options.no.examples.map((example) => example.row).filter((row) => yes.has(row)), [], `${name}: a row is not a yes and a no`);
};

const assertOptionPosted = (option: typeof MECHANICAL_DATA.yes, sent: SentOption, label: string) => {
  assert.deepEqual(Object.keys(sent), ["what", "not_for", "examples"], label);
  assert.deepEqual([sent.what, sent.not_for], [option.what, option.notFor]);
  assert.ok(option.what !== "" && option.notFor !== "" && option.examples.length >= 2, `${label} says what it is, what it is not for, and gives examples`);
  assert.deepEqual(sent.examples.map((text: string) => text.split(":", 1)[0]), option.examples.map((example) => example.row));
  for (const example of option.examples) {
    assert.match(example.row, ROW_REF);
    assert.match(example.merged, MERGED);
  }
};

const ask = (type: string, criteria: unknown) => violation({ questions: { q: { type, instructions: "?", criteria } } });

test("CONTROLS for the schema check: a description that is a number, or a score level that is null, is the API's refusal -- so passing it is not vacuous (#4752)", () => {
  assert.equal(ask("choice", { yes: { what: "x", not_for: "y", examples: ["z"] }, no: null }), null, "structure, and a choice's null, are what the API takes");
  assert.equal(ask("score", [{ summary: "a", signals: ["b"] }, "c"]), null);
  assert.match(ask("choice", { yes: 3, no: "n" })!, /^q\.criteria\.yes: number is none of string, object, array, null$/);
  assert.match(ask("score", [{ summary: "a" }, null])!, /^q\.criteria\[1\]: null is none of string, object, array$/);
  assert.match(ask("score", [])!, /^q\.criteria: needs at least 1 items$/);
  assert.match(ask("score", { a: "b" })!, /^q\.criteria: object is not array$/);
});

test("the state is the row's four structured fields and never its body, beside the structured criteria (#4752)", async () => {
  const { sent } = await postedQuestions(rowOf({ body: bodyOf({ extra: `${SECRET_BODY_TEXT}\n\n` }) }));
  assert.deepEqual(Object.keys((sent as SentRequest).state), ["title", "region", "acceptance", "doneWhen"]);
  assert.ok(!JSON.stringify(sent).includes(SECRET_BODY_TEXT));
});
