/** The case of `spec-lint-promotion.test.ts` that asks git which files `origin/main` holds. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { sandboxGitEnvironment } from "../lib/git-environment.ts";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { specLintDependencies } from "../row-file/roadmap-and-milestone-checks/promotion-gate.ts";

test("1. MUTATION TARGET: file existence is read from origin/main, not the working tree (a stale checkout must not refuse a file that exists)", () => {
  const root = temporaryDirectory("spec-lint-origin-");
  const git = (...commandArguments: string[]) => execFileSync("git", ["-C", root, "-c", "user.email=t@t", "-c", "user.name=t", ...commandArguments], { encoding: "utf8", env: sandboxGitEnvironment() });
  git("init", "-q", "-b", "main");
  mkdirSync(join(root, "src"));
  writeFileSync(join(root, "src", "on-main.ts"), "export {};\n");
  git("add", "-A");
  git("commit", "-q", "-m", "on main");
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  writeFileSync(join(root, "src", "only-in-the-tree.ts"), "export {};\n");
  const dependencies = specLintDependencies({ "": root });
  assert.equal(dependencies.fileExists("src/on-main.ts"), true, "on origin/main: exists");
  assert.equal(dependencies.fileExists("src/only-in-the-tree.ts"), false, "in the working tree only: not on origin/main, so absent (this is what a worker's PR will be checked against)");
  unlinkSync(join(root, "src", "on-main.ts"));
  assert.equal(dependencies.fileExists("src/on-main.ts"), true, "deleted from the working tree but still on origin/main: still exists, which is why the tree is not asked");
});
