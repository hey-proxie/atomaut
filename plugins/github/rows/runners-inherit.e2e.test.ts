// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- `exec` answers from a table, and the real-process case puts a stub `gh` first on PATH: the real one is never reached
/**
 * A11-160 (step 9): THE RUNNER `pr-open` ASKS THE CODE HOST FOR GIVES `gh` THE TERMINAL, NO BOUND, AND THE VARIABLES THE GATE'S WRAPPER READS, ON THE CHILD ALONE. `pr:open create` is the one call whose output the author
 * reads as it is printed, and the wrapper exits 75 for a create it held for a rate limit: the status must come back, and the variable that lets the create through (#4397) must be on the child and on nothing else.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../../src/lib/temporary-fixture.ts";
import { realExec } from "../../../src/plugins/real-seams.ts";
import { runnerWith } from "./runners.ts";
import type { RestoreEnvironmentOptions } from "./runners-inherit.types.ts";
import type { ExitStatusError } from "../../../src/crash-recover.types.ts";

test("#4898 AND #4397 THROUGH THE REAL PROCESS: the child carries the variable and this process does not; the wrapper's exit 75 comes back as a failure with that status", () => {
  const root = temporaryDirectory("runners-inherit-");
  const { PATH, A11Y_PR_OPEN: before } = process.env;
  try {
    assertChildCarriesVariable(root);
  } finally {
    restoreEnvironment({ PATH, before });
  }
});

/** Runs `gh pr create` through a runner that hands the child two variables, with a stub `gh` in `root` that writes what it saw and exits 75, and asserts what the child saw and that this process saw none of it. */
function assertChildCarriesVariable(root: string): void {
  const seen = join(root, "seen");
  writeFileSync(join(root, "gh"), `#!/bin/sh\necho "\${A11Y_PR_OPEN:-unset} \${A11Y_GH_QUEUED_TO:-unset} $*" > "${seen}"\nexit 75\n`, { mode: 0o755 });
  chmodSync(join(root, "gh"), 0o755);
  const logged: string[] = [];
  delete process.env.A11Y_PR_OPEN;
  process.env.PATH = `${root}:${process.env.PATH ?? ""}`;
  const run = runnerWith({ exec: realExec, execAsync: () => Promise.reject(new Error("not asked")), log: (line) => { logged.push(line); }, env: process.env },
    { inherit: true, env: { A11Y_PR_OPEN: "1", A11Y_GH_QUEUED_TO: "/tmp/entry" } });
  assert.throws(() => run(["pr", "create", "--draft"]), (error: ExitStatusError) => error.status === 75);
  assert.equal(readFileSync(seen, "utf8").trim(), "1 /tmp/entry pr create --draft");
  assert.equal(process.env.A11Y_PR_OPEN, undefined, "the variable is on the child only, so the row's Acceptance command never inherits it");
  assert.deepEqual(logged, [], "the terminal is the child's own: nothing is re-printed");
}

/** Puts `PATH` back, and `A11Y_PR_OPEN` as it was `before` when it was set. */
function restoreEnvironment({ PATH, before }: RestoreEnvironmentOptions): void {
  process.env.PATH = PATH;
  if (before !== undefined) process.env.A11Y_PR_OPEN = before;
}
