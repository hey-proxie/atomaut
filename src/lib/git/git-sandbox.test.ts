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
 * THE CASES THAT MAKE A SANDBOX, so that start `git` ((1), the refusals of (2), and (3)), are in `git-sandbox.e2e.test.ts`; this file starts no program.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import { describeSurvivor, removeUntilSettled } from "./git-sandbox.ts";
import type { SandboxWorkflow } from "./git-sandbox.types.ts";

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
