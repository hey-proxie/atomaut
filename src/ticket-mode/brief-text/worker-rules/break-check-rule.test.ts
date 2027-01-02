/** HEY-439: the worker's brief asks for `break-check` before the pull request opens, and says that it blocks nothing. HEY-489: in every repository, and never a fault in the real tree. */
import assert from "node:assert/strict";
import { test } from "node:test";

import { BREAK_CHECK_RULE } from "./break-check-rule.ts";

const unsaid = (...expected: string[]): string[] => expected.filter((words) => !BREAK_CHECK_RULE.includes(words));

test("HEY-489: a worker never writes a fault into its real tree, and nothing tells it to make one by hand", () => {
  assert.deepEqual(unsaid("Never write a fault into your real worktree, by hand or by a script"), []);
  assert.doesNotMatch(BREAK_CHECK_RULE, /hand-fault|by hand runs/);
});

test("HEY-489: the command runs in every worktree, alone where the repository has a selector and else with the test command", () => {
  assert.deepEqual(unsaid("Before you open the pull request, run `atomaut break-check` in every worktree", "alone where the repository has `scripts/tests-reaching.ts`", "`atomaut break-check -- <the test command for what you changed>`",
    "`--base origin/<the branch the pull request merges into>`"), []);
});

test("HEY-489: the worker's own faults go in a file of four fields, for Python, another kind and a NOT RUN one", () => {
  assert.deepEqual(unsaid("For Python, for a kind of fault it does not make, and for one it reports `NOT RUN`", "`--faults <file>`", "\"name\"", "\"path\"", "\"old\"", "\"new\""), []);
});

test("HEY-489: the command named is the smallest, and a stopped run goes on", () => {
  assert.deepEqual(unsaid("Name the smallest command that holds the change", "it runs once for each fault", "goes on where it was when you run the same command again"), []);
});

test("HEY-439: its table goes in the body", () => {
  assert.deepEqual(unsaid("under `## Break check`", "gets a test, or one line saying why it cannot matter", "puts its last line there", "leave the `NOT RUN` rows out"), []);
});

test("HEY-439: the check blocks nothing", () => {
  assert.deepEqual(unsaid("It blocks nothing", "a busy host, a `NOT RUN`, an exit of 2 or any other failure", "carry on"), []);
});

test("HEY-505: an exit of 3 asks for the command to be corrected once, and still blocks nothing", () => {
  assert.deepEqual(unsaid("An exit of 3 means the test command failed or ran no test with no fault in place", "correct the command and run it once more", "quote its first line and carry on"), []);
});

test("HEY-575: a chosen set is complete, and the worker does not work round the limit", () => {
  assert.deepEqual(unsaid("A run tries at most 15 faults", "`atomaut.breakCheckFaults`", "the set it chose is complete: do not run the rest of the change's faults, raise the limit or split the change to reach it", "a second file tries any you still need"), []);
});

test("HEY-575: every form is started as background work, since a check that gives way outlasts a shell command", () => {
  assert.deepEqual(unsaid("Start every form as background work", "it can take 25 minutes, and with a command or `--faults` 40, and longer when it gives way to other runs and waits to go on", "a selector run keeps no journal, so stopping it loses what it tried"), []);
});

test("the whole check runs once for a pull request, and only what was not caught runs again", () => {
  assert.deepEqual(unsaid("run only the faults that were not caught, from a `--faults` file", "Run the whole check once for a pull request, when the change is finished", "not again after a review round or a rebase, where only what that round changed is tried"), []);
});
