/**
 * A11-301: `withGitSandbox` (this repository's, over the toolchain's) removes a sandbox a late writer is still putting files into, and refuses, naming what
 * is in it, one that cannot be removed. `src/lib/git/git-sandbox.ts` says what CI saw and what was not established.
 *
 *   (1) THE LEFTOVER, REPRODUCED -- a removal that a late writer undoes (a file put back into `.git/objects` after `rmSync` returned). The toolchain's
 *       own helper is refused (CONTROL, so the leftover is the one that raises the error); this repository's removes the tree again, until it is gone.
 *       A writer that is a real process on a clock was tried first and was flaky on a loaded runner; see `lateWriter`.
 *   (2) NOTHING IS SWALLOWED -- a removal that never takes effect is still `SandboxNotRemovedError`, after the survivor has been described; a refusal
 *       that is not transient is thrown on the first try.
 *   (3) THE USUAL WRITER IS NOT STARTED -- the sandbox repository has `maintenance.auto=false` and `gc.auto=0`.
 *
 * The `git` a sandbox is made with is answered here, so this file starts no program. (3) asks a real sandbox repository and is in `git-sandbox.e2e.test.ts`.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { withGitSandbox as toolchainWithGitSandbox } from "@hey-proxie/toolchain/lib/git-sandbox";
import { parse } from "yaml";

import { answeringProgramsSync } from "../stand-ins/stand-in-programs.test.support.ts";
import type { StandIn, SyncCodeUnderTest } from "../stand-ins/stand-in-programs.test.support.types.ts";
import { describeSurvivor, removeUntilSettled, withGitSandbox } from "./git-sandbox.ts";
import type { LateWriter, SandboxWorkflow } from "./git-sandbox.types.ts";

/** How many removals a late writer undoes, in `lateWriter`. */
const UNDONE_REMOVALS = 2;

/**
 * A removal that a late writer undoes: the tree is removed, and then the writer puts a file back into `.git/objects`, as a detached `git` would. The first
 * `undone` removals are undone, so what is left after them is a directory that exists although `rmSync` returned. Driven by call count and not by a child
 * process on a clock: CI's first version of this test used a child writing for 600 ms, and on a loaded runner the child was descheduled for longer than the
 * helper waited (or ran out before the removal), so the test passed or failed with the load and not with the helper.
 */
function lateWriter(): LateWriter {
  let removals = 0;
  return {
    remove: (directory) => {
      removals++;
      rmSync(directory, { recursive: true, force: true });
      if (removals > UNDONE_REMOVALS) return;
      mkdirSync(join(directory, ".git/objects/late"), { recursive: true });
      writeFileSync(join(directory, ".git/objects/late/f"), "x");
    },
    removals: () => removals,
  };
}

/** Answers `git`: the program `file`, run in `cwd` with `args`, succeeds, and its `init` leaves the `.git` folder a removal's report names. */
const sandboxGit: StandIn = ({ file, args, cwd }) => {
  if (file !== "git") return undefined;
  if (args.includes("init")) mkdirSync(join(cwd, ".git"), { recursive: true });
  return { stdout: "" };
};
const answered = <T>(run: SyncCodeUnderTest<T>): T => answeringProgramsSync(sandboxGit, run);

test("A11-301 (1) CONTROL: after a removal that a late writer undoes, the toolchain's helper refuses with SandboxNotRemovedError", () => {
  const writer = lateWriter();
  let directory = "";
  assert.throws(
    () => answered(() => toolchainWithGitSandbox((box) => { directory = box.dir; }, undefined, { remove: writer.remove })),
    (error: unknown) => Error.isError(error) && error.name === "SandboxNotRemovedError" && error.message.includes(directory),
  );
  assert.equal(writer.removals(), 1, "the toolchain's helper removes once");
  rmSync(directory, { recursive: true, force: true });
});

test("A11-301 (1) BEHAVIOUR: this repository's helper removes the whole tree again, and the directory is gone when it returns", () => {
  const writer = lateWriter();
  let directory = "";
  answered(() => withGitSandbox((box) => { directory = box.dir; }, { plan: { remove: writer.remove, pauseMs: 1, settleMs: 1 } }));
  assert.ok(directory.length > 0);
  assert.equal(existsSync(directory), false, "gone when the helper returns");
  assert.equal(writer.removals(), UNDONE_REMOVALS + 1, "one removal per undoing, and the one that held");
});

test("A11-301 (2) CONTROL: a removal that never takes effect is still SandboxNotRemovedError, and the survivor is described first", () => {
  const lines: string[] = [];
  let directory = "";
  assert.throws(
    () => answered(() => withGitSandbox((box) => { directory = box.dir; }, { plan: { remove: () => {}, attempts: 3, pauseMs: 1, report: (line) => { lines.push(line); } } })),
    (error: unknown) => Error.isError(error) && error.name === "SandboxNotRemovedError" && error.message.includes(directory),
  );
  assert.equal(lines.length, 1);
  assert.ok(lines[0]?.includes(directory) && lines[0].includes(".git"), `the report names the directory and what is in it: ${lines[0]}`);
  rmSync(directory, { recursive: true, force: true });
});

test("A11-301 (2) BEHAVIOUR: the last transient refusal is named in the report, so its errno is not lost when the directory survives", () => {
  const lines: string[] = [];
  let directory = "";
  assert.throws(
    () => answered(() => withGitSandbox((box) => { directory = box.dir; }, { plan: {
      remove: () => { throw Object.assign(new Error("busy"), { code: "ENOTEMPTY" }); },
      attempts: 2,
      pauseMs: 1,
      report: (line) => { lines.push(line); },
    } })),
    (error: unknown) => Error.isError(error) && error.name === "SandboxNotRemovedError",
  );
  assert.match(lines[0] ?? "", /last refusal: ENOTEMPTY/);
  rmSync(directory, { recursive: true, force: true });
});

test("A11-301 (2) BEHAVIOUR: a refusal that is not transient is thrown on the first try, not retried", () => {
  const directory = join(process.env.TMPDIR ?? "/tmp", "never-made");
  let calls = 0;
  const refusal = Object.assign(new Error("denied"), { code: "EACCES" });
  assert.throws(() => removeUntilSettled(directory, { remove: () => { calls++; throw refusal; }, attempts: 5, pauseMs: 1 }), refusal);
  assert.equal(calls, 1);
});

test("A11-301 (2) BEHAVIOUR: a transient refusal is run again, and a directory that comes back during the settle is removed again", () => {
  const directory = join(process.env.TMPDIR ?? "/tmp", "a11-301-settle");
  mkdirSync(directory, { recursive: true });
  assertSettlesOnThirdRemoval(directory);
});

function assertSettlesOnThirdRemoval(directory: string): void {
  try {
    assert.equal(removalsUntilSettled(directory), 3);
    assert.equal(existsSync(directory), false);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

/**
 * Counts the removals a settle loop makes. The second removal is followed by a `mkdir`, a writer creating the directory again between the removal and the settle check.
 * @param directory the sandbox directory to remove
 */
function removalsUntilSettled(directory: string): number {
  let calls = 0;
  removeUntilSettled(directory, {
    remove: (target) => {
      calls++;
      if (calls === 1) throw Object.assign(new Error("busy"), { code: "ENOTEMPTY" });
      rmSync(target, { recursive: true, force: true });
      if (calls === 2) mkdirSync(target);
    },
    attempts: 5,
    pauseMs: 1,
    settleMs: 1,
  });
  return calls;
}

test("A11-301 (2) describeSurvivor names the entries, and says so when it cannot list", () => {
  const directory = join(process.env.TMPDIR ?? "/tmp", "a11-301-survivor");
  mkdirSync(join(directory, ".git/objects"), { recursive: true });
  assertNamesWhatSurvived(directory);
  assert.match(describeSurvivor(directory), /could not be listed after its removal \(ENOENT\)/);
});

function assertNamesWhatSurvived(directory: string): void {
  try {
    writeFileSync(join(directory, ".git/objects/maintenance.lock"), "");
    assertNamesTheLock(describeSurvivor(directory));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function assertNamesTheLock(line: string): void {
  assert.match(line, /holds 3 entries/);
  assert.match(line, /\.git\/objects\/maintenance\.lock/);
}

test("A11-301 (4) BEHAVIOUR: the 30-run workflow cancels a run that a newer push to the same pull request supersedes", () => {
  const workflowPath = fileURLToPath(new URL("../../../.github/workflows/sandbox-repeat.yml", import.meta.url));
  const workflow = parse(readFileSync(workflowPath, "utf8")) as SandboxWorkflow;
  assert.equal(workflow.concurrency?.["cancel-in-progress"], true);
  assert.match(workflow.concurrency?.group ?? "", /github\.event\.pull_request\.number/, "the group is per pull request, so two pull requests do not cancel each other");
});
