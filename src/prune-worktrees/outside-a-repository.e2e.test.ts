import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { runCli } from "./prune-worktrees-e2e-fixture.ts";

const scratch = mkdtempSync(join(tmpdir(), "prune-outside-"));
after(() => rmSync(scratch, { recursive: true, force: true }));

/** Runs the prune as the hourly unit does, in `directory`. */
const pruneIn = (directory: string) => runCli(directory, "--apply");

test("a prune outside a repository says so and ends well, with no stack trace", () => {
  const plain = join(scratch, "plain");
  mkdirSync(plain);
  const { status, stdout, stderr } = pruneIn(plain);
  assert.deepEqual({ status, stdout, stderr }, { status: 0, stdout: `${plain} is not a git repository: it has no worktrees to prune\n`, stderr: "" });
});

test("a repository git cannot read is still a failure, never taken for a directory outside one", () => {
  const broken = join(scratch, "broken");
  for (const folder of ["objects", "refs"]) mkdirSync(join(broken, ".git", folder), { recursive: true });
  writeFileSync(join(broken, ".git", "HEAD"), "ref: refs/heads/main\n");
  writeFileSync(join(broken, ".git", "config"), "[core\n");
  assert.notEqual(pruneIn(broken).status, 0);
});
