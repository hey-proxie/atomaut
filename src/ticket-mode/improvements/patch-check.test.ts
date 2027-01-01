/** HEY-642: a proposal may only add one passage to one text of the worker's brief. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

import { CHANGEABLE, checkedPassage, MAX_PASSAGE } from "./patch-check.ts";

const BRIEF = [
  'import { RULE } from "./rule.ts";',
  'const NAMED: Readonly<Record<string, string>> = { other: "no cause" };',
  'export function briefText(kind: string): string {',
  '  const step = kind === "draft pr" ? "Open a draft." : "Open it.";',
  '  return `# Work\n3. Finish any it misses. ${step}\n${RULE}${NAMED[kind]}${join("a b")}`;',
  '}',
].join("\n");

const checked = (after: string) => checkedPassage({ before: BRIEF, after });
const changed = (old: string, next: string) => checked(BRIEF.replace(old, () => next));

test("one passage added inside a text of the brief is accepted", () => {
  assert.deepEqual(changed("it misses.", "it misses. Check each one."), { passage: "Check each one. ", refusal: null });
  assert.equal(changed('"Open it."', '"Open it. Say why."').passage, " Say why.");
  assert.equal(changed("# Work", "# Work today").passage, " today");
});

test("a deletion, a reworded rule and two insertions are refused", () => {
  for (const after of [BRIEF.replace("Finish any it misses. ", ""), BRIEF.replace("Finish any", "Skip any"), BRIEF.replace("# Work", "# Work!").replace("misses.", "misses!."), BRIEF]) {
    assert.equal(checked(after).refusal, "the patch does more than add one passage");
  }
});

test("a new interpolation, a code change and a broken file are refused", () => {
  assert.match(changed("it misses.", "it misses. ${kind}").refusal as string, /would put code/);
  assert.equal(changed('kind === "draft pr"', 'kind !== "x" && kind === "draft pr"').refusal, "the patch changes code, not only a text");
  assert.equal(changed("it misses.", "it misses. `; process.exit(1); `").refusal, "the patch changes code, not only a text");
  assert.equal(changed("it misses.", "it misses. `").refusal, "the patched file does not parse");
  assert.equal(changed("it misses.", "it misses.`, x = `").refusal, "the patch changes code, not only a text");
  assert.equal(changed('import { RULE }', '// a note\nimport { RULE }').refusal, "the patch does not add to one text");
});

test("a text the code reads as a value is not the brief's: a module's path, a key's value, a comparison and an argument", () => {
  for (const [old, next] of [['"./rule.ts"', '"./other/rule.ts"'], ['"no cause"', '"no cause at all"'], ['"draft pr"', '"draft prs"'], ['"a b"', '"a b c"']]) {
    assert.equal(changed(old, next).refusal, "the passage is not inside a text of the brief", old);
  }
});

test("a passage of the most characters is accepted and one more is refused", () => {
  assert.equal(changed("it misses.", `it misses.${"x".repeat(MAX_PASSAGE)}`).refusal, null);
  assert.match(changed("it misses.", `it misses.${"x".repeat(MAX_PASSAGE + 1)}`).refusal as string, /601 characters, and may be 600/);
});

test("the one file a proposal may change is the worker's brief, and a sentence of it can be added to", () => {
  assert.deepEqual(CHANGEABLE, ["src/ticket-mode/worker-files/work-brief.ts"]);
  const brief = readFileSync(new URL("../worker-files/work-brief.ts", import.meta.url), "utf8");
  const after = brief.replace("and finish any it misses.", "and finish any it misses. Check each criterion by running something, and write down what it showed.");
  assert.notEqual(after, brief);
  assert.equal(checkedPassage({ before: brief, after }).refusal, null);
});
