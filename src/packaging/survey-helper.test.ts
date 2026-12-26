// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every `gh` task here runs through the code host's runner, which the test substitutes, and every other program is a function this file passes in
/**
 * The `survey` helper's cases that start no program. The ones over real `git grep` and the CLI are in `survey-helper.e2e.test.ts`.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { survey, render, DEFAULT_READ_LIMIT } from "../readings/survey-program.ts";
import type { Result } from "../readings/survey.types.ts";
import { forgetActivation, substituteCodeHost } from "../plugins/active.ts";
import { createFakeCodeHost } from "../plugins/fakes/code-host.ts";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import type { BatchRunner, ExitedError, FailedResult } from "./survey-helper.types.ts";

/** No case here reads a tracked file, so a run that is called at all is a fault. */
const execRun = (): never => { throw new Error("no case here starts a program"); };

/** A spawn that fails with exit status 128, as `git grep` does on a real error. */
const failingRun = (): never => {
  const error = new Error("fatal: bad thing") as ExitedError;
  error.status = 128;
  throw error;
};

/** Throws the refusal the code host gives for a `gh` call on an issue that is not there. */
const refuseGhCall = (): never => { throw new Error("Command failed: gh issue view 99\nHTTP 404: Not Found"); };

/** A runner for the fake code host that refuses every `gh` call as a not-found issue. */
const refusingGhRunner = () => refuseGhCall;

/** The file text a read task is answered with in the refused batch. */
const helloText = (): string => "hello\n";

/** The batch whose `gh` task the code host refuses, and whose `read` task is still answered. */
const runRefusedGhBatch = (): Result[] => survey([{ kind: "gh", args: ["issue", "view", "99"] }, { kind: "read", path: "x" }], { cwd: "/", run: execRun, readFile: helloText as never });

function refusingGhBatch(): BatchRunner {
  const host = createFakeCodeHost();
  substituteCodeHost({ ...host, rows: { ...host.rows!, runnerWith: refusingGhRunner } });
  return runRefusedGhBatch;
}

function assertRefusedGhIsOwnEntry(results: Result[]): void {
  assert.deepEqual(results[0], { task: { kind: "gh", args: ["issue", "view", "99"] }, ok: false, error: "Command failed: gh issue view 99" });
  assert.equal(results[1].ok, true, "one task's failure must not discard the other's answer");
}

function assertDefaultReadWindow(root: string): void {
  const [result] = survey([{ kind: "read", path: "many.txt" }], { cwd: root, run: execRun });
  const lines = (result.ok ? result.output : "").split("\n");
  assert.equal(lines.length, DEFAULT_READ_LIMIT);
  assert.equal(lines[0], "1\tL1");
  assert.equal(lines[DEFAULT_READ_LIMIT - 1], `${DEFAULT_READ_LIMIT}\tL${DEFAULT_READ_LIMIT}`);
}

test("#2690: a `gh` task the code host refuses is that task's named failure (the first line of why), and the rest of the batch is answered", () => {
  const runBatch = refusingGhBatch();
  try {
    assertRefusedGhIsOwnEntry(runBatch());
  } finally {
    forgetActivation();
  }
});

test("#2690: a real grep failure (not exit 1) is reported ok:false, and does not stop the rest of the batch", () => {
  const results = survey([
    { kind: "grep", pattern: "x", paths: ["missing.txt"] },
    { kind: "read", path: "irrelevant" },
  ], { cwd: "/", run: failingRun as never, readFile: (() => "content\n") as never });
  assert.equal(results[0].ok, false);
  assert.match((results[0] as FailedResult).error, /bad thing/);
  assert.equal(results[1].ok, true, "one task's failure must not discard the other's answer");
});

test("#2690: an unrecognised task kind is refused as its OWN entry, and does not stop the others", () => {
  const results = survey([
    { kind: "read", path: "x" },
    { kind: "bogus" } as never,
  ], { cwd: "/", run: execRun, readFile: (() => "hello\n") as never });
  assert.equal(results[0].ok, true);
  assert.equal(results[1].ok, false);
  assert.match((results[1] as FailedResult).error, /unknown task kind/);
});

test("#2690: a read task with no offset/limit defaults to the range engineer.md names (from line 1, 200 lines)", () => {
  const root = temporaryDirectory("a11y-survey-read-");
  writeFileSync(join(root, "many.txt"), `${Array.from({ length: 250 }, (_unused, i) => `L${i + 1}`).join("\n")}\n`);
  assertDefaultReadWindow(root);
});

test("#2690: render prints one heading per task, in order, and names a failure inline", () => {
  const text = render([
    { task: { kind: "grep", pattern: "X", paths: ["a.txt"] }, ok: true, output: "a.txt:1:X" },
    { task: { kind: "gh", args: ["issue", "view", "1"] }, ok: false, error: "boom" },
  ]);
  const parts = text.split("\n\n");
  assert.equal(parts.length, 2);
  assert.match(parts[0], /^### grep -e X -- a\.txt\na\.txt:1:X$/);
  assert.match(parts[1], /^### gh issue view 1\nERROR: boom$/);
});
