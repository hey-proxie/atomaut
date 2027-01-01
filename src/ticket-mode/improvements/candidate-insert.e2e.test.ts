/** HEY-642: a model's passage made into a candidate, in a clone of a disposable repository. */
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";

import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { repository } from "./candidate.test.support.ts";
import { insertedCandidate, openClone } from "./candidate.ts";

const PASSAGE = "Write down what each check showed.";

test("the passage goes right after its sentence, in a commit that changes the brief alone, and a sentence found twice or never is refused", () => {
  const { source } = repository();
  const work = temporaryDirectory("improve-insert-");
  const opened = openClone({ source, work });
  assert.equal(opened.clone, join(work, "repo"));
  assert.ok(opened.brief.includes("3. Check your diff"));
  assert.throws(() => insertedCandidate(opened, { after: "not in the brief.", add: PASSAGE }), /in the brief never, and must be there once/);
  assert.throws(() => insertedCandidate(opened, { after: "export const", add: PASSAGE }), /in the brief 2 times, and must be there once/);
  assert.throws(() => insertedCandidate({ ...opened, brief: opened.brief }, { after: "// The end.", add: PASSAGE }), /code|text/);
});

test("an inserted passage is checked as a person's patch is", () => {
  const { source } = repository();
  const opened = openClone({ source, work: temporaryDirectory("improve-insert-") });
  const made = insertedCandidate(opened, { after: "finish any it misses.", add: PASSAGE });
  assert.equal(made.passage, ` ${PASSAGE}`);
  assert.match(made.diff, /\+3\. Check your diff against what was asked, and finish any it misses\. Write down what each check showed\./);
});
