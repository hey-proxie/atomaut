/**
 * no-token: none -- pure: the text is made from the values given here
 * module: what the brief tells the worker of a further part of a plan step (HEY-353)
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { stepPartText } from "./step-part-text.ts";

const PART_URL = "https://github.com/a11ign/a/pull/15";
const TICKET = { key: "HEY-1", closing: "Closes" };

/** Assert that `text` holds every one of `said`. */
function assertSays(text: string, said: readonly string[]): void {
  for (const each of said) assert.ok(text.includes(each), `the text says: ${each}\n${text}`);
}

test("HEY-353: a further part of a middle step is told what merged, how to start and both ways to end", () => {
  assertSays(stepPartText({ step: 2, of: 4 }, [PART_URL], TICKET), ["part of step 2 of 4", `- ${PART_URL}`, "section for step 2 in the plan", "git merge origin/", "open a NEW pull request",
    "`Partial: step 1 of 4; <what remains>`", "`Part-of: step 2 of 4`", "`Partial: step 2 of 4; <what remains>`, with no `Part-of:` line"]);
});

test("HEY-353: a further part with nothing left to build is told to open no pull request", () => {
  assertSays(stepPartText({ step: 2, of: 4 }, [PART_URL], TICKET), ["open no pull request and report none of those above", "`checked` outcome with `\"finished\": false`"]);
  assertSays(stepPartText({ step: 4, of: 4 }, [PART_URL], TICKET), ["open no pull request and report none of those above", "`checked` outcome with `\"finished\": true`"]);
});

test("HEY-353: the last step is finished with the closing word", () => {
  const text = stepPartText({ step: 4, of: 4 }, [PART_URL], TICKET);
  assertSays(text, ["`Partial: step 3 of 4; <what remains>`", "`Part-of: step 4 of 4`", "`Closes HEY-1`, with no `Partial:` and no `Part-of:` line"]);
  assert.ok(!text.includes("`Partial: step 4 of 4"));
});

test("HEY-353: a part of step 1, with no step recorded, is still told to bring the branch up to date", () => {
  assertSays(stepPartText({ step: 1, of: 4 }, [], TICKET), ["no pull request recorded", "`Partial: step 0 of 4; <what remains>`", "git merge origin/"]);
});
