// eslint-disable-next-line clean-code-book/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- pure: the pass, its pull requests and the ticket's words are given here, and nothing is read
/** HEY-301: what the worker of a pass of a repeating step is told. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { repeatingPassText } from "./repeating-pass-text.ts";

const PASS = { pass: 3, step: 2, words: "pass 3 of step 2 (repeats): measure the rest" };
const MERGED = ["https://github.com/a11ign/a/pull/7", "https://github.com/a11ign/a/pull/8"];
const TICKET = { key: "HEY-1", closing: "Closes" };

/** The brief's section for PASS after `merged`. */
const textAfter = (merged: readonly string[] = MERGED): string => repeatingPassText(PASS, merged, TICKET);

/** The bullet of `text` that begins with a dash and `start`, or nothing. */
const ending = (text: string, start: string): string => text.split("\n").find((line) => line.startsWith(`- ${start}`)) ?? "";

/** Asserts that the ending of the brief that begins `start` says each of `said`. */
function assertEnding(start: string, said: readonly string[]): void {
  const line = ending(textAfter(), start);
  for (const words of said) assert.ok(line.includes(words), `"${start}" says: ${words}`);
}

test("HEY-301: the brief of a pass names the pass, what the earlier ones merged and what the last one said", () => {
  const text = textAfter();
  for (const said of ["for pass 3 of step 2, which repeats", `- ${MERGED[0]}\n- ${MERGED[1]}`, `What the last pass said: ${PASS.words}`, "git merge origin/<the repository's default branch>", "open a NEW pull request", "Do ONE pass only"]) {
    assert.ok(text.includes(said), `the brief says: ${said}`);
  }
});

test("HEY-301: the brief of a pass with no merged pull request says so", () => {
  assert.ok(textAfter([]).includes("- no pull request recorded"));
});

test("HEY-301: the first ending, work remains, is the next pass's `Partial:` words", () => {
  assertEnding("Work remains", ["`Partial: pass 3 of step 2 (repeats): <what remains>`", "`partial`", "queues the next pass when it merges"]);
});

test("HEY-301: the second ending, the loop is done and steps follow, names the step with or without a pull request", () => {
  assertEnding("The loop is done and steps follow", ["`Partial: step 2 of <M>`", "`\"finished\": false`", "a `left` that begins `step 2 of <M>`"]);
});

test("HEY-301: the third ending, the loop is done and nothing follows, completes the ticket", () => {
  assertEnding("The loop is done and nothing follows", ["`Closes HEY-1`", "`\"finished\": true`"]);
});

test("HEY-301: the fourth ending, a pass that found nothing, is a `checked` that counts towards the limit", () => {
  assertEnding("This pass found nothing to change", ["`checked`", "`\"finished\": false`", "`left`", "Three passes in a row that merge nothing ask a person"]);
});
