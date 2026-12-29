import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { sandboxGitEnvironment } from "../lib/git-environment.ts";
import { temporaryDirectoryForFile } from "../lib/temporary-fixture.ts";
import { thrownFields } from "../lib/thrown.ts";
import type { WorktreeFixture } from "./owned-worktree.types.ts";

/**
 * Runs `git` with a test identity and returns its trimmed output.
 * @param commandArguments the `git` arguments
 * @param cwd the directory to run in
 */
const git = (commandArguments: string[], cwd: string) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...commandArguments], { cwd, encoding: "utf8", env: sandboxGitEnvironment() }).trim();

/**
 * A primary checkout with one commit, where `.git` is a directory as the tool checkout's is, and a `gh` that always fails: a launch that gets past the guard stops at its first read and writes nothing to GitHub.
 * @returns the root, the primary checkout and the directory holding the fake `gh`
 */
function fixture(): WorktreeFixture {
  const root = realpathSync(temporaryDirectoryForFile("unpark-4202-"));
  const primary = join(root, "agent-org");
  mkdirSync(primary);
  git(["init", "-q", "-b", "main"], primary);
  writeFileSync(join(primary, "f.txt"), "x\n");
  git(["add", "f.txt"], primary);
  git(["commit", "-q", "-m", "one"], primary);
  const fakeBin = join(root, "bin");
  mkdirSync(fakeBin);
  writeFileSync(join(fakeBin, "gh"), "#!/bin/sh\necho 'fake gh: refused' >&2\nexit 1\n");
  chmodSync(join(fakeBin, "gh"), 0o755);
  return { root, primary, fakeBin };
}

/** One repository for the file: the cases run in order, and only the last one dirties the tick's tree. */
const fx = fixture();

test("(#4202) CONTROL: row-file launched from a checkout whose .git is a directory is refused -- the guard stays, and the refusal is what the tick met", () => {
  const ran = (() => { try { execFileSync(process.execPath, [new URL("../commands/row-file-cli.ts", import.meta.url).pathname, "--promote=1", "--session=work-gate"], { cwd: fx.primary, encoding: "utf8", stdio: "pipe" }); return ""; } catch (error) { return String(thrownFields(error).stderr); } })();
  assert.match(ran, /REFUSED -- launched from .*which is not a linked worktree: its \.git is a directory/, "the primary-checkout fixture is the real refused shape");
});
