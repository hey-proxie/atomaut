import assert from "node:assert/strict";
import { test } from "node:test";

import { readVerdictForAnswer } from "./verdict.ts";

const LINES = [
  "**Review of #1 at `h1`, by reviewer-1: needs a decision.**",
  "",
  "The plan decision is: “Code-host contract 5.8 becomes 5.9, for the two optional callbacks.”",
  "",
  "Reading 1 (hold the plan): make the planned change.",
  "Reading 2 (accept the departure): record that 5.9 is taken,",
  "so this one is 5.10.",
  "I recommend Reading 2 because the base already declares 5.9.",
];

const read = (lines: readonly string[] = LINES) => readVerdictForAnswer(lines.join("\n"));
const swapped = (from: string, to: string): string[] => LINES.map((line) => line.split(from).join(to));

test("HEY-52: Reading 2 is read up to the recommendation, and the decision from the quote before Reading 1", () => {
  assert.deepEqual(read(), { reading2: "record that 5.9 is taken,\nso this one is 5.10.", quoted: ["Code-host contract 5.8 becomes 5.9, for the two optional callbacks."] });
});

test("HEY-52: straight quotes, a markdown quote and bold labels read the same", () => {
  const found = read(["> Only outages of the code host are narrowed.", "The plan says `\"the worker count stays as \\\"set\\\"\"`", "**Reading 1 (hold the plan):** hold.", "**Reading 2 (accept the departure):** record it.", "", "I recommend **Reading 2**."]);
  assert.deepEqual(found, { reading2: "record it.", quoted: ["the worker count stays as \"set\"", "Only outages of the code host are narrowed."] });
});

test("HEY-52: a verdict with one reading, or an empty Reading 2, waits for a person", () => {
  assert.deepEqual(read(LINES.filter((line) => !line.startsWith("Reading 1"))), { parked: "the verdict does not give both readings" });
  assert.deepEqual(read(LINES.filter((line) => !line.startsWith("Reading 2"))), { parked: "the verdict does not give both readings" });
  assert.deepEqual(read(["Reading 1 (hold the plan): a.", "Reading 2 (accept the departure):", "", "I recommend Reading 2."]), { parked: "Reading 2 says nothing" });
});

test("HEY-52: only a recommendation of Reading 2 with no condition is for the answerer", () => {
  assert.deepEqual(read(swapped("I recommend Reading 2 because", "Either will do, because")), { parked: "the reviewer recommends no reading" });
  assert.deepEqual(read(swapped("I recommend Reading 2", "I recommend Reading 1")), { parked: "the reviewer recommends Reading 1" });
  for (const word of ["if", "unless", "Otherwise"]) {
    assert.deepEqual(read(swapped("because the base", `${word} the base`)), { parked: "the reviewer's recommendation has a condition" }, word);
  }
  assert.ok("reading2" in read([...LINES, "", "The rest is met if the tests pass."]), "a later paragraph sets no condition");
});

test("HEY-52: a recommendation against Reading 2, or one whose sentence opens with its condition, is not for the answerer", () => {
  assert.deepEqual(read(swapped("I recommend Reading 2", "I do not recommend Reading 2")), { parked: "the reviewer recommends no reading" });
  assert.deepEqual(read(swapped("I recommend Reading 2", "If the lane is read, I recommend Reading 2")), { parked: "the reviewer's recommendation has a condition" });
  assert.ok("reading2" in read(swapped("I recommend Reading 2", "The base does not allow 5.9, so I recommend Reading 2")));
});

const readThenFollowedBy = (after: readonly string[]) => read(["Reading 1 (hold the plan): a.", "Reading 2 (accept the departure): b,", "and c.", ...after, "I recommend Reading 2."]);

test("HEY-52: Reading 2 ends at a blank line, a heading or the other reading", () => {
  for (const after of [["", "More words."], ["## Also"], ["Reading 1 (hold the plan): again."]]) assert.deepEqual(readThenFollowedBy(after), { reading2: "b,\nand c.", quoted: [] }, after[0]);
});
