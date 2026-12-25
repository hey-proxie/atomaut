// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- `exec` answers from a table; the real-process case is in the end-to-end file
/**
 * A11-160 (step 9): THE RUNNER `pr-open` ASKS THE CODE HOST FOR GIVES `gh` THE TERMINAL, NO BOUND, AND THE VARIABLES THE GATE'S WRAPPER READS, ON THE CHILD ALONE. `pr:open create` is the one call whose output the author
 * reads as it is printed, and the wrapper exits 75 for a create it held for a rate limit: the status must come back, and the variable that lets the create through (#4397) must be on the child and on nothing else.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { ExecOptions, ExecResult } from "../../../src/plugins/manifest.ts";
import { runnerWith } from "./runners.ts";
import type { RecordedExecCall } from "./runners-inherit.types.ts";

test("a runner with `inherit` and `env` hands the process the terminal and the variables, and nothing else it was not asked for", () => {
  const called: RecordedExecCall[] = [];
  const exec = (_file: string, arguments_: readonly string[], options: ExecOptions = {}): ExecResult => { called.push({ args: arguments_, options }); return { status: 0, stdout: "", stderr: "", signal: null }; };
  const dependencies = { exec, execAsync: () => Promise.reject(new Error("not asked")), log: () => undefined, env: {} };
  runnerWith(dependencies, { inherit: true, env: { A11Y_PR_OPEN: "1" } })(["pr", "create"]);
  assert.deepEqual(called, [{ args: ["pr", "create"], options: { inherit: true, env: { A11Y_PR_OPEN: "1" } } }]);
  runnerWith(dependencies)(["pr", "list"]);
  assert.deepEqual(called[1].options, {}, "a runner that asks for neither inherits nothing");
});
