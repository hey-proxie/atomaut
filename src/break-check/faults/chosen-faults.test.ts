/** HEY-575: of more faults than a run tries, a set spread over the changed files by their changed lines, the same every time */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { Fault, Run } from "../index.types.ts";
import { runTrials } from "../trials.ts";
import { chosenOf } from "./chosen-faults.ts";

const fault = (file: string, start: number): Fault => ({ file, line: start, words: `break ${file} at ${start}`, start, end: start + 1, text: "x" });
const dataFault = (start: number): Fault => ({ ...fault("a.ts", start), isData: true });
const faultsIn = (file: string, count: number): Fault[] => Array.from({ length: count }, (_, start) => fault(file, start));
const perFile = (faults: readonly Fault[]): Record<string, number> => {
  const counts: Record<string, number> = {};
  for (const { file } of faults) counts[file] = (counts[file] ?? 0) + 1;
  return counts;
};
const linesOf = (lines: Record<string, number>): ReadonlyMap<string, number> => new Map(Object.entries(lines));

/** 37 files and 218 faults: 33 files of 6 and 4 of 5, each file with as many changed lines as its number. */
const NAMES = Array.from({ length: 37 }, (_, at) => `src/f${String(at + 1).padStart(2, "0")}.ts`);
const MADE_UP = NAMES.flatMap((file, at) => faultsIn(file, at < 33 ? 6 : 5));
const CHANGED = new Map(NAMES.map((file, at) => [file, at + 1]));

test("HEY-575: of 218 faults in 37 files, 60 are chosen, every file among them, and the same set comes twice, in whatever order they are given", () => {
  assert.equal(MADE_UP.length, 218);
  const first = chosenOf(MADE_UP, { most: 60, changedLines: CHANGED });
  assert.equal(first.faults.length, 60);
  assert.equal(new Set(first.faults.map(({ file }) => file)).size, 37);
  assert.deepEqual(chosenOf(MADE_UP, { most: 60, changedLines: CHANGED }), first);
  const reversed = chosenOf(MADE_UP.toReversed(), { most: 60, changedLines: new Map([...CHANGED].toReversed()) });
  assert.deepEqual(reversed.faults, first.faults.toReversed());
  assert.deepEqual({ ...first.choice, notChosen: first.choice?.notChosen.length }, { total: 218, files: 37, filesLeft: 0, isByLines: true, notChosen: 158 });
});

test("HEY-575: the 60 chosen are tried, and none of the other 158", async () => {
  const { faults, choice } = chosenOf(MADE_UP, { most: 60, changedLines: CHANGED });
  const ran: Fault[] = [];
  const run: Run = async ({ files, fault: faulty }) => {
    if (faulty !== null) ran.push(faulty);
    return { stopped: null, wallMs: 1, report: { tests: files.map((testPath) => ({ testPath, fullName: "t", status: "pass" })) } };
  };
  const tests = Object.fromEntries(NAMES.map((file) => [file, [{ test: "a.test.ts", distance: 1 }]]));
  const { tried } = await runTrials({ faults, tests, jobs: 4, deadline: 10, now: () => 0, run });
  assert.equal(tried.length, 60);
  assert.equal(ran.length, 60);
  assert.ok(ran.every((each) => !choice?.notChosen.includes(each)));
});

test("HEY-575: what is left after one for each file follows the changed lines, by largest remainder and then by name", () => {
  const faults = [...faultsIn("a.ts", 20), ...faultsIn("b.ts", 20), ...faultsIn("c.ts", 20)];
  const by = (lines: Record<string, number>, most: number): Record<string, number> => perFile(chosenOf(faults, { most, changedLines: linesOf(lines) }).faults);
  assert.deepEqual(by({ "a.ts": 60, "b.ts": 30, "c.ts": 10 }, 13), { "a.ts": 7, "b.ts": 4, "c.ts": 2 });
  assert.deepEqual(by({ "a.ts": 10, "b.ts": 10, "c.ts": 80 }, 6), { "a.ts": 1, "b.ts": 1, "c.ts": 4 });
  assert.deepEqual(by({ "a.ts": 1, "b.ts": 1, "c.ts": 1 }, 5), { "a.ts": 2, "b.ts": 2, "c.ts": 1 });
  assert.deepEqual(by({ "a.ts": 1, "b.ts": 5, "c.ts": 1 }, 4), { "a.ts": 1, "b.ts": 2, "c.ts": 1 });
});

test("HEY-575: a file with fewer faults than its part passes the rest on to the others by their lines", () => {
  const faults = [...faultsIn("a.ts", 2), ...faultsIn("b.ts", 30), ...faultsIn("c.ts", 30)];
  const { faults: chosen } = chosenOf(faults, { most: 12, changedLines: linesOf({ "a.ts": 1000, "b.ts": 20, "c.ts": 10 }) });
  assert.deepEqual(perFile(chosen), { "a.ts": 2, "b.ts": 6, "c.ts": 4 });
});

test("HEY-575: with more files than the limit, the files with the most changed lines get one each, ties by name, and the rest are counted", () => {
  const faults = ["a.ts", "b.ts", "c.ts", "d.ts"].flatMap((file) => faultsIn(file, 2));
  const { faults: chosen, choice } = chosenOf(faults, { most: 2, changedLines: linesOf({ "a.ts": 1, "b.ts": 5, "c.ts": 9, "d.ts": 5 }) });
  assert.deepEqual(perFile(chosen), { "b.ts": 1, "c.ts": 1 });
  assert.equal(choice?.filesLeft, 2);
});

test("HEY-575: with no more faults than the limit all are tried, and no choice is said; one more is a choice", () => {
  const faults = faultsIn("a.ts", 3);
  assert.deepEqual(chosenOf(faults, { most: 3, changedLines: null }), { faults });
  const over = chosenOf(faults, { most: 2, changedLines: null });
  assert.equal(over.faults.length, 2);
  assert.equal(over.choice?.notChosen.length, 1);
});

test("HEY-575: a faults file has no changed lines, so each file counts by its number of faults", () => {
  const { faults, choice } = chosenOf([...faultsIn("a.ts", 9), ...faultsIn("b.ts", 3)], { most: 6, changedLines: null });
  assert.deepEqual(perFile(faults), { "a.ts": 4, "b.ts": 2 });
  assert.equal(choice?.isByLines, false);
});

test("HEY-575: within a file the chosen are at even steps down it, not from its top", () => {
  const { faults } = chosenOf(faultsIn("a.ts", 9).toReversed(), { most: 3, changedLines: null });
  assert.deepEqual(faults.map(({ start }) => start).toSorted((a, b) => a - b), [1, 4, 7]);
});

test("HEY-575: faults of what the code does are chosen before those of literals and list members", () => {
  const faults = [dataFault(0), dataFault(1), dataFault(2), fault("a.ts", 3), fault("a.ts", 4)];
  const starts = (most: number): number[] => chosenOf(faults, { most, changedLines: null }).faults.map(({ start }) => start);
  assert.deepEqual(starts(2), [3, 4]);
  assert.deepEqual(starts(3), [1, 3, 4]);
  assert.deepEqual(starts(1), [4]);
});

test("HEY-575: a tie between files goes by name, in whatever order the faults come", () => {
  const faults = ["c.ts", "b.ts", "a.ts"].flatMap((file) => faultsIn(file, 3));
  const changedLines = linesOf({ "a.ts": 5, "b.ts": 5, "c.ts": 5 });
  assert.deepEqual(perFile(chosenOf(faults, { most: 2, changedLines }).faults), { "a.ts": 1, "b.ts": 1 });
  assert.deepEqual(perFile(chosenOf(faults, { most: 4, changedLines }).faults), { "a.ts": 2, "b.ts": 1, "c.ts": 1 });
});

const at = (start: number, end: number, text: string): Fault => ({ ...fault("a.ts", start), end, text });
const picked = (faults: readonly Fault[], most: number): string[] =>
  chosenOf(faults, { most, changedLines: null }).faults.map(({ start, end, text }) => `${start}-${end} ${text}`).toSorted((a, b) => a.localeCompare(b));

test("HEY-575: a file's faults are stepped through by where they start, then where they end, then what they put there, whatever order they come in", () => {
  for (const faults of [[at(0, 1, "x"), at(1, 2, "x"), at(2, 3, "x"), at(3, 4, "x")], [at(2, 3, "x"), at(0, 1, "x"), at(3, 4, "x"), at(1, 2, "x")]]) {
    assert.deepEqual(picked(faults, 2), ["1-2 x", "3-4 x"]);
  }
  for (const faults of [[at(0, 9, "x"), at(1, 2, "x")], [at(1, 2, "x"), at(0, 9, "x")]]) assert.deepEqual(picked(faults, 1), ["1-2 x"]);
  for (const faults of [[at(0, 2, "x"), at(0, 5, "x")], [at(0, 5, "x"), at(0, 2, "x")]]) assert.deepEqual(picked(faults, 1), ["0-5 x"]);
  for (const faults of [[at(0, 1, "a"), at(0, 1, "b")], [at(0, 1, "b"), at(0, 1, "a")]]) assert.deepEqual(picked(faults, 1), ["0-1 b"]);
});
