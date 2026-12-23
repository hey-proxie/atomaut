// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- pure
import { test } from "node:test";
import assert from "node:assert/strict";
import { stepNamed } from "./board-view/plan-steps.ts";
import { closingWordOf } from "./closing-word.ts";

const PULL_IN_A = "https://github.com/a11ign/a/pull/1";
const PULL_IN_B = "https://github.com/a11ign/b/pull/2";

test("A11-274: a pull request of a step that is not the plan's last says Refs, even with every sibling merged", () => {
  assert.deepEqual(closingWordOf({ key: "A11-1", step: { step: 1, of: 2 }, partial: null, siblings: [] }), { key: "A11-1", word: "refs", open: [], merged: [] });
  assert.equal(closingWordOf({ key: "A11-1", step: { step: 1, of: 2 }, partial: null, siblings: [{ url: PULL_IN_A, state: "merged" }] }).word, "refs");
});

test("A11-274: on the last step, a pull request with a sibling still open says Refs, and names the open one", () => {
  assert.deepEqual(closingWordOf({ key: "A11-1", step: { step: 2, of: 2 }, partial: null, siblings: [{ url: PULL_IN_A, state: "open" }, { url: PULL_IN_B, state: "merged" }] }), { key: "A11-1", word: "refs", open: [PULL_IN_A], merged: [PULL_IN_B] });
});

test("A11-274: on the last step, a pull request whose siblings have all merged says Closes, and names them", () => {
  assert.deepEqual(closingWordOf({ key: "A11-1", step: { step: 2, of: 2 }, partial: null, siblings: [{ url: PULL_IN_A, state: "merged" }, { url: PULL_IN_B, state: "merged" }] }), { key: "A11-1", word: "closes", open: [], merged: [PULL_IN_A, PULL_IN_B] });
});

test("A11-274: a one-step ticket's pull request with no siblings says Closes, and a step that is not named is read as one step", () => {
  assert.deepEqual(closingWordOf({ key: "A11-1", step: null, partial: null, siblings: [] }), { key: "A11-1", word: "closes", open: [], merged: [] });
  assert.equal(closingWordOf({ key: "A11-1", step: null, partial: null, siblings: [{ url: PULL_IN_A, state: "open" }] }).word, "refs", "a sibling still open keeps it Refs whatever the step");
});

test("A11-274: a sibling closed without merging is neither open nor merged, and decides nothing", () => {
  assert.deepEqual(closingWordOf({ key: "A11-1", step: null, partial: null, siblings: [{ url: PULL_IN_A, state: "closed" }] }), { key: "A11-1", word: "closes", open: [], merged: [] });
});

const MERGED = [{ url: PULL_IN_A, state: "merged" }] as const;
const wordOf = (partial: string, siblings: Parameters<typeof closingWordOf>[0]["siblings"] = MERGED) => closingWordOf({ key: "A11-1", step: stepNamed(partial), partial, siblings }).word;

test("HEY-140: a Partial: line that leaves the ticket to do says Refs, with every sibling merged or with none, whatever its step count", () => {
  const loop = "pass 3 of the development loop (open-ended)";
  assert.equal(wordOf(loop), "refs");
  assert.equal(wordOf(loop, []), "refs");
  assert.equal(wordOf("step 2 of 2"), "refs");
});

test("HEY-140: a Partial: line that says the ticket completes on the merges, or that nothing remains, keeps the last to merge on Closes", () => {
  assert.equal(wordOf("The ticket completes when both have merged."), "closes");
  assert.equal(wordOf("step 2 of 2. The ticket completes when both have merged."), "closes");
  assert.equal(wordOf("none; this is the last step"), "closes");
  assert.equal(wordOf("step 1 of 2. The ticket completes when both have merged."), "refs", "a step is left, whatever the line says of the merges");
});

test("HEY-140: a template's placeholder left on the Partial: line declares nothing, so the last to merge says Closes", () => {
  assert.equal(wordOf("<what remains>"), "closes");
});
