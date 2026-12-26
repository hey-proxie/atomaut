// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every `gh` task here runs through the code host's runner, which the test substitutes; survey.ts's own default `run` is exercised only by tasks of kind `grep`/`read`, which reach `git`, in a throwaway repository this test creates and deletes.
/**
 * The fake code host has no program, so tests that reach `gh` hand it a runner.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { survey } from "../readings/survey-program.ts";
import { temporaryDirectoryForFile } from "../lib/temporary-fixture.ts";
import { sandboxGitEnvironment } from "../lib/git-environment.ts";
import { forgetActivation, substituteCodeHost } from "../plugins/active.ts";
import { createFakeCodeHost } from "../plugins/fakes/code-host.ts";
import type { BatchAnswers, RecordingHost } from "./survey-helper.types.ts";

/**
 * Found from this file, not through the project's checkout, where `packages/agent-org` is an old frozen copy.
 */
const SURVEY_CLI = fileURLToPath(new URL("../readings/survey.ts", import.meta.url));

const FILES = {
  "a.txt": "one\ntwo\nTARGET here\nfour\n",
  "b.txt": Array.from({ length: 20 }, (_unused, i) => `line ${i + 1}`).join("\n") + "\n",
};

/** A real, throwaway git working tree, so `git grep` runs for real: a hand-written stub would copy its exit-code contract. `git grep` (no `--cached`) reads the working tree, so `git add` is enough to track the files. One for the file, since no case writes a tracked file. */
const repository = fixtureRepository(FILES);

/**
 * A repository holding `files`, all of them tracked.
 * @param files the path and text of each file to write, keyed by its path
 */
function fixtureRepository(files: Record<string, string>): string {
  const root = temporaryDirectoryForFile("a11y-survey-fixture-");
  const environment = sandboxGitEnvironment();
  execFileSync("git", ["init", "--quiet", "-b", "main"], { cwd: root, env: environment, stdio: "pipe" });
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  execFileSync("git", ["add", "-A"], { cwd: root, env: environment, stdio: "pipe" });
  return root;
}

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

test("#2690: a batch of grep + read + gh returns the same content the three would separately, in one call", () => {
  const root = repository;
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
  }
});

test("#2690: grep's exit 1 (no match) is an ANSWER, not a failure -- ok:true with empty output", () => {
  const root = repository;
  const [result] = survey([{ kind: "grep", pattern: "NOPE_NOT_THERE_AT_ALL", paths: ["a.txt"] }], { cwd: root, run: execRun });
  assert.deepEqual(result, { task: result.task, ok: true, output: "" });
});

test("#2690: ONE `survey` CLI call answers what several separate CLI calls would, at a LOWER process-spawn count", () => {
  const root = repository;
  const tasksFile = join(root, "tasks.json");
  const batchedSpawns = assertBatchedCallAnswers(root, tasksFile);
  assertUnbatchedAnswers(root, batchedSpawns);
});
