/** HEY-439: the worker's brief asks for `break-check` before the pull request opens, and says that it blocks nothing. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { BREAK_CHECK_RULE } from "./break-check-rule.ts";

test("HEY-439: the command runs before the pull request opens, where the repository says which tests reach a file, and its table goes in the body", () => {
  for (const words of ["Before you open the pull request, run `atomaut break-check`", "each worktree whose repository has `scripts/tests-reaching.ts`", "`--base origin/<the branch the pull request merges into>`", "under `## Break check`",
    "It can take 10 minutes", "gets a test, or one line saying why it cannot matter", "puts its last line there", "leave the `NOT RUN` rows out"]) {
    assert.ok(BREAK_CHECK_RULE.includes(words), `the rule says "${words}"`);
  }
});

test("HEY-439: the check blocks nothing", () => {
  for (const words of ["It blocks nothing", "a busy host, a `NOT RUN`, an exit of 2 or any other failure", "carry on"]) assert.ok(BREAK_CHECK_RULE.includes(words), `the rule says "${words}"`);
});

test("HEY-439: a fault the command tried is not made again by hand, and one made by hand runs inside limits", () => {
  for (const words of ["Do not repeat by hand what it tried", "the run answers it for each fault it made and has no `NOT RUN` row for", "a catch by a failing test is only counted", "Linux with systemd", "make no fault there that could loop", "atomaut budget run --name=hand-fault --single --memory=2G -- timeout <three times the unbroken run, in seconds> <test command>", "a limit of 4 GB"]) {
    assert.ok(BREAK_CHECK_RULE.includes(words), `the rule says "${words}"`);
  }
});
