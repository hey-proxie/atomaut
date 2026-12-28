/**
 * The command as a person runs it, listing: a flag it does not take is refused, and the bare command removes nothing.
 * `dryRun` is computed in `main()` from `process.argv`, so a mutation there passes every test that calls the export and removes worktrees on an unattended run.
 * A refused flag is therefore run through the CLI, since an acceptance command's verdict is its exit code and a nonzero correct answer cannot be one.
 */
import { buildNamedTrees, runCli } from "./prune-worktrees-e2e-fixture.ts";

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { test } from "node:test";

test("#669: `--dry-run` is REFUSED BY NAME with a nonzero exit, and the message says what it does take", () => {
  const { root } = buildNamedTrees();
  const { status, stderr } = runCli(root, "--dry-run");
  assert.notEqual(status, 0, "a refused flag must exit nonzero -- an ignored flag runs the default");
  assert.match(stderr, /unknown flag --dry-run/);
  assert.match(stderr, /--apply/, "the refusal must name the flag that does exist, not just reject");
});

test("#669 THE WHOLE POINT: the bare command REPORTS and every worktree is still on disk afterwards", () => {
  const { root, merged, dirtyUncommitted, standing } = buildNamedTrees();
  const { status, stdout } = runCli(root);
  assert.equal(status, 0);
  assert.match(stdout, /^WOULD REMOVE /, "the default must say WOULD REMOVE, never `removed`");
  assert.match(stdout, /pass --apply to remove them/);
  for (const path of [merged, dirtyUncommitted, standing]) {
    assert.ok(existsSync(path), `the default removed ${path} -- it must remove NOTHING`);
  }
});
