/**
 * The stalled-queue check's reads of real git, and its command line's refusals.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { thrownBy } from "../../lib/processes/thrown-by.ts";
import { mergeTreeConflict } from "../../queue/queue-stalled-program/merge-conflict.ts";
import type { CommandFailure } from "./queue-stalled.types.ts";

const SCRIPT = resolve(dirname(fileURLToPath(import.meta.url)), "../../queue/queue-stalled.ts");

test("mergeTreeConflict: runs the REAL git binary against real objects in this repo -- own head vs. own "
  + "head is trivially clean", () => {
  const head = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8", env: sandboxGitEnvironment() }).trim();
  const result = mergeTreeConflict(head, head, (commandArguments) => {
    try {
      const stdout = execFileSync("git", commandArguments, { encoding: "utf8", env: sandboxGitEnvironment() });
      return { status: 0, stdout };
    } catch (error) {
      const failure = error as CommandFailure;
      return { status: failure.status ?? 1, stdout: failure.stdout ?? "" };
    }
  });
  assert.equal(result.conflict, false);
});

test("queue-stalled.ts refuses an unknown flag rather than silently ignoring it", () => {
  const error = thrownBy(() => execFileSync("node", [SCRIPT, "--bogus"], { encoding: "utf8", stdio: "pipe" }));
  assert.ok(error, "an unknown flag must exit non-zero, not silently run the default");
  assert.equal(error.status, 2);
  assert.match(String(error.stderr), /unknown flag --bogus/);
});

test("queue-stalled.ts refuses to run without GITHUB_REPOSITORY -- CANNOT ASK, never a guessed default", () => {
  const environment = { ...process.env };
  delete environment.GITHUB_REPOSITORY;
  const error = thrownBy(() => execFileSync("node", [SCRIPT], { encoding: "utf8", stdio: "pipe", env: environment }));
  assert.ok(error, "with no repo to examine, the script must refuse rather than guess one");
  assert.equal(error.status, 2);
  assert.match(String(error.stderr), /GITHUB_REPOSITORY is unset/);
});
