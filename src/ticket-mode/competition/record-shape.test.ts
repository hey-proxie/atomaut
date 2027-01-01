import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { runCompetition } from "./competition.ts";
import { stageOf, World } from "./fakes.ts";
import { spentUsd } from "./record.ts";
import { SCENARIOS } from "./scenarios.ts";

const preferred = SCENARIOS.find(({ name }) => name === "preferred") as (typeof SCENARIOS)[number];

const end = { answer: { kind: "built", isCheckPassed: true, changedLines: 1, patch: "a.patch" }, usd: 1, tokens: null, ms: 5 };
const build = { key: "build-a", shareUsd: 1.5, end };
const review = { key: "review-1-1", shareUsd: 0.25, end: { ...end, answer: { picked: "a", blocks: [] } } };
const record = { version: 1, starts: 0, startedAt: 0, programs: [build, review], result: null };
const won = { kind: "winner", candidate: "a", patch: "a.patch", reason: "why" };

const withProgram = (program: unknown) => ({ ...record, programs: [program] });
const withEnd = (changed: object) => withProgram({ ...build, end: { ...end, ...changed } });
const withAnswer = (changed: object) => withEnd({ answer: { ...end.answer, ...changed } });
const withReview = (changed: object) => withProgram({ ...review, end: { ...end, answer: { picked: "a", blocks: [], ...changed } } });

/** Each record that must be refused, by the place its refusal names. */
const WRONG: readonly (readonly [unknown, RegExp])[] = [
  [null, /is not an object/],
  [{ ...record, version: 2 }, /version/],
  [{ ...record, starts: -1 }, /starts/],
  [{ ...record, starts: 0.5 }, /starts/],
  [{ ...record, startedAt: null }, /startedAt/],
  [{ ...record, programs: {} }, /programs/],
  [withProgram({}), /program 1: key/],
  [withProgram(null), /program 1 is not an object/],
  [withProgram({ ...build, key: "build-c" }), /program 1: key/],
  [withProgram({ ...build, key: ["build-a"] }), /program 1: key/],
  [withProgram({ ...build, shareUsd: -1 }), /shareUsd/],
  [withProgram({ ...build, shareUsd: null }), /shareUsd/],
  [withProgram({ key: "build-a", shareUsd: 1 }), /end is not an object/],
  [withEnd({ usd: "1" }), /end: usd/],
  [withEnd({ tokens: "1" }), /end: tokens/],
  [withEnd({ ms: null }), /end: ms/],
  [withEnd({ answer: null }), /answer: kind/],
  [withAnswer({ kind: "toString" }), /answer: kind/],
  [withAnswer({ kind: ["built"] }), /answer: kind/],
  [withAnswer({ isCheckPassed: "yes" }), /isCheckPassed/],
  [withAnswer({ changedLines: null }), /changedLines/],
  [withAnswer({ patch: "" }), /patch/],
  [withReview({ picked: "c" }), /picked/],
  [withReview({ blocks: ["c"] }), /blocks/],
  [withReview({ blocks: "a" }), /blocks/],
  [{ ...record, result: {} }, /result: kind/],
  [{ ...record, result: { ...won, candidate: "c" } }, /candidate/],
  [{ ...record, result: { ...won, patch: 1 } }, /patch/],
  [{ ...record, result: { kind: "person" } }, /result: reason/],
];

async function assertRefused([wrong, why]: (typeof WRONG)[number]): Promise<void> {
  const text = JSON.stringify(wrong);
  const { result, programs, kept } = await opening(text);
  assert.equal(result.kind, "ordinary", text);
  assert.match(result.reason, why);
  assert.deepEqual([programs, kept], [[], text]);
}

/** What the competition answers for a record holding `text`, what it started and what the record then holds. */
async function opening(text: string) {
  const path = join(temporaryDirectory("competition-record-"), "record.json");
  writeFileSync(path, text);
  const world = new World();
  const result = await runCompetition(stageOf(preferred, world, path));
  return { result, programs: world.programs, kept: readFileSync(path, "utf8") };
}

test("HEY-641: a record with any part malformed starts nothing, is left as it was and says which part", async () => {
  await Promise.all(WRONG.map((each) => assertRefused(each)));
});

test("HEY-641: a well formed record is read, with each kind of answer and result", async () => {
  const others = [{ kind: "unfinished" }, { kind: "lost" }].map((answer) => withEnd({ answer }));
  const results = [won, { kind: "person", reason: "why" }, { kind: "cancelled", reason: "why" }].map((result) => ({ ...record, result }));
  const read = await Promise.all([record, withReview({ picked: null }), withReview({ picked: "tie", blocks: ["b"] }), ...others, ...results].map((each) => opening(JSON.stringify(each))));
  assert.deepEqual(read.filter(({ result }) => result.reason.includes("record.json")), []);
});

test("HEY-641: a cost below 0 counts at the program's whole share", () => {
  const programs = [{ key: "build-a", shareUsd: 1.5, end: { answer: { kind: "lost" as const }, usd: -1, tokens: null, ms: 0 } }];
  assert.equal(spentUsd({ version: 1, starts: 1, startedAt: 0, result: null, programs }, "build"), 1.5);
});

test("HEY-641: a removed ticket with a record that cannot be read ends as removed", async () => {
  const path = join(temporaryDirectory("competition-record-"), "record.json");
  writeFileSync(path, "{");
  const world = new World();
  world.removal.abort();
  const result = await runCompetition(stageOf(preferred, world, path));
  assert.equal(result.kind, "cancelled");
});
