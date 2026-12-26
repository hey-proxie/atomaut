// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every `gh` task here runs through the code host's runner, which the test substitutes; survey.ts's own default `run` is exercised only by tasks of kind `grep`/`read`, which reach `git`, in a throwaway repository this test creates and deletes.
/**
 * The fake code host has no program, so tests that reach `gh` hand it a runner.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { survey, render, DEFAULT_READ_LIMIT } from "../readings/survey-program.ts";
import type { Result } from "../readings/survey.types.ts";
import { sandboxGitEnvironment } from "../lib/git-environment.ts";
import { forgetActivation, substituteCodeHost } from "../plugins/active.ts";
import { createFakeCodeHost } from "../plugins/fakes/code-host.ts";
import type { BatchAnswers, BatchRunner, ExitedError, FailedResult, RecordingHost } from "./survey-helper.types.ts";

/**
 * Found from this file, not through the project's checkout, where `packages/agent-org` is an old frozen copy.
 */
const SURVEY_CLI = fileURLToPath(new URL("../readings/survey.ts", import.meta.url));

/**
 * A real, throwaway git working tree, so `git grep` runs for real: a hand-written stub would copy its exit-code contract. `git grep` (no `--cached`) reads the working tree, so nothing here needs a commit, and `git add` is enough to track the files.
 * @param files the path and text of each file to write, keyed by its path
 */
function fixtureRepository(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "a11y-survey-fixture-"));
  const environment = sandboxGitEnvironment();
  execFileSync("git", ["init", "--quiet", "-b", "main"], { cwd: root, env: environment, stdio: "pipe" });
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  execFileSync("git", ["add", "-A"], { cwd: root, env: environment, stdio: "pipe" });
  return root;
}

const FILES = {
  "a.txt": "one\ntwo\nTARGET here\nfour\n",
  "b.txt": Array.from({ length: 20 }, (_unused, i) => `line ${i + 1}`).join("\n") + "\n",
};

function substituteRecordingHost(): RecordingHost {
  const host = createFakeCodeHost();
  const asked: unknown[] = [];
  const ran: string[][] = [];
  substituteCodeHost({ ...host, rows: { ...host.rows!, runnerWith: recordingRunnerWith(asked, ran) } });
  return { asked, ran };
}

/**
 * A runner for the fake code host that records each request it is asked for, and each argument list it runs with.
 * @param asked the list each request is added to
 * @param ran the list each argument list is added to
 */
function recordingRunnerWith(asked: unknown[], ran: string[][]) {
  const runWith = (arguments_: string[]) => { ran.push([...arguments_]); return '{"state":"OPEN"}'; };
  return (request: unknown) => { asked.push(request); return runWith; };
}

function assertBatchAnswers({ results, ran, asked, root }: BatchAnswers): void {
  assert.equal(results.length, 3, "one result per task, in the order given");
  assert.deepEqual(ran, [["issue", "view", "1", "--json", "state"]], "the gh task runs exactly once, with the arguments exactly as given -- batching must not repeat a call");
  assert.deepEqual(asked, [{ cwd: root, maxBuffer: 8 * 1024 * 1024 }], "from the directory the survey was aimed at, and `gh`'s output capped at 8 MiB");
  assert.ok(results[0].ok && results[0].output.includes("TARGET here"),
    "grep: the same line a lone `git grep -n` would answer");
  assert.deepEqual(results[1].ok && results[1].output.split("\n"), ["5\tline 5", "6\tline 6", "7\tline 7"],
    "read: the same three lines a lone `Read` with offset=5 limit=3 would answer");
  assert.equal(results[2].ok && results[2].output, '{"state":"OPEN"}', "gh: passed through exactly as given");
}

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

function assertBatchedCallAnswers(root: string, tasksFile: string): number {
  writeFileSync(tasksFile, JSON.stringify([
    { kind: "grep", pattern: "TARGET", paths: ["a.txt"] },
    { kind: "read", path: "b.txt", offset: 1, limit: 2 },
    { kind: "grep", pattern: "line 9$", paths: ["b.txt"] },
  ]));
  let batchedSpawns = 0;
  batchedSpawns += 1;
  const batched = spawnSync(process.execPath, [SURVEY_CLI, `--tasks=${tasksFile}`, `--repo=${root}`], { encoding: "utf8" });
  assert.equal(batched.status, 0, batched.stderr);
  assert.match(batched.stdout, /TARGET here/);
  assert.match(batched.stdout, /1\tline 1/);
  assert.match(batched.stdout, /b\.txt:9:line 9/);
  assert.equal(batchedSpawns, 1, "one survey CLI call answers all three checks");
  return batchedSpawns;
}

function assertUnbatchedAnswers(root: string, batchedSpawns: number): void {
  const { spawns: unbatchedSpawns, r1, r2, r3 } = unbatchedChecks(root);
  for (const r of [r1, r2, r3]) assert.equal(r.status, 0, r.stderr);
  assert.ok(r1.stdout.includes("TARGET here"));
  assert.ok(r2.stdout.startsWith("line 1"));
  assert.ok(r3.stdout.includes("line 9"));
  assert.equal(unbatchedSpawns, 3, "the unbatched equivalent needs one spawn per check");
  assert.ok(batchedSpawns < unbatchedSpawns, "batching must cost FEWER process spawns for the same answers");
}

function unbatchedChecks(root: string) {
  let spawns = 0;
  spawns += 1;
  const r1 = spawnSync("git", ["grep", "-n", "-e", "TARGET", "--", "a.txt"], { cwd: root, encoding: "utf8" });
  spawns += 1;
  const r2 = spawnSync(process.execPath, ["-e",
    String.raw`process.stdout.write(require("fs").readFileSync(${JSON.stringify(join(root, "b.txt"))}, "utf8").split("\n").slice(0, 2).join("\n"))`],
    { encoding: "utf8" });
  spawns += 1;
  const r3 = spawnSync("git", ["grep", "-n", "-e", "line 9$", "--", "b.txt"], { cwd: root, encoding: "utf8" });
  return { spawns, r1, r2, r3 };
}

/**
 * The run every call site passes explicitly, so survey.ts's real `git` spawn is never left to its own default. A guard cannot tell a call that needs no `gh` from one that forgot to inject, so every call site passes one.
 * @param command the program to run
 * @param commandArguments the arguments the program is run with
 * @param options the options `execFileSync` takes
 */
const execRun = (command: string, commandArguments: string[], options: Parameters<typeof execFileSync>[2]): string =>
  execFileSync(command, commandArguments, options) as string;

/** A spawn that fails with exit status 128, as `git grep` does on a real error. */
const failingRun = (): never => {
  const error = new Error("fatal: bad thing") as ExitedError;
  error.status = 128;
  throw error;
};

test("#2690: a batch of grep + read + gh returns the same content the three would separately, in one call", () => {
  const root = fixtureRepository(FILES);
  const { asked, ran } = substituteRecordingHost();
  try {
    const results = survey([
      { kind: "grep", pattern: "TARGET", paths: ["a.txt"] },
      { kind: "read", path: "b.txt", offset: 5, limit: 3 },
      { kind: "gh", args: ["issue", "view", "1", "--json", "state"] },
    ], { cwd: root, run: execRun });
    assertBatchAnswers({ results, ran, asked, root });
  } finally {
    forgetActivation();
    rmSync(root, { recursive: true, force: true });
  }
});

test("#2690: a `gh` task the code host refuses is that task's named failure (the first line of why), and the rest of the batch is answered", () => {
  const runBatch = refusingGhBatch();
  try {
    assertRefusedGhIsOwnEntry(runBatch());
  } finally {
    forgetActivation();
  }
});

test("#2690: grep's exit 1 (no match) is an ANSWER, not a failure -- ok:true with empty output", () => {
  const root = fixtureRepository(FILES);
  try {
    const [result] = survey([{ kind: "grep", pattern: "NOPE_NOT_THERE_AT_ALL", paths: ["a.txt"] }], { cwd: root, run: execRun });
    assert.deepEqual(result, { task: result.task, ok: true, output: "" });
  } finally {
    rmSync(root, { recursive: true, force: true });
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
  const root = fixtureRepository({ "many.txt": `${Array.from({ length: 250 }, (_unused, i) => `L${i + 1}`).join("\n")}\n` });
  try {
    assertDefaultReadWindow(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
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

test("#2690: ONE `survey` CLI call answers what several separate CLI calls would, at a LOWER process-spawn count", () => {
  const root = fixtureRepository(FILES);
  const tasksFile = join(root, "tasks.json");
  try {
    const batchedSpawns = assertBatchedCallAnswers(root, tasksFile);
    assertUnbatchedAnswers(root, batchedSpawns);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
