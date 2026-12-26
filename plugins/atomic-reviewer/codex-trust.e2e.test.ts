// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- a temporary CODEX_HOME and temporary clones; nothing reads or writes the real ~/.codex, and `git` runs only in temporary folders
/** The clone root Codex is told to trust is what `git` answers for a checkout, so these ask the real `git`. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { temporaryDirectory } from "../../src/lib/temporary-fixture.ts";
import { canonicalPath, cloneRootOf, codexTrustSeam, readTrustConfig, trustLevelOf } from "./codex-trust.ts";

/** A machine: a CODEX_HOME, and two clones the host file names. */
function machine() {
  const root = temporaryDirectory("codex-trust-");
  const codexHome = join(root, "codex");
  const clones = { alpha: join(root, "repos", "alpha"), beta: join(root, "repos", "beta") };
  for (const clone of Object.values(clones)) mkdirSync(clone, { recursive: true });
  const file = join(root, "codex", "config.toml");
  const seams = { env: { CODEX_HOME: codexHome }, clones };
  const write = (text: string) => { mkdirSync(codexHome, { recursive: true }); writeFileSync(file, text); };
  return { root, codexHome, clones, file, seams, write };
}

/**
 * Runs `git` as the plugin's `execAsync` does: a status and the output, as a promise.
 * @param file the program to run, `git`
 * @param arguments_ the arguments it is run with
 */
const gitExec = async (file: string, arguments_: readonly string[]) => {
  const run = spawnSync(file, [...arguments_], { encoding: "utf8" });
  return { status: run.status, stdout: run.stdout, stderr: run.stderr };
};

test("a linked worktree's clone root is its main clone, not the worktree, and that is the root the seam trusts", async () => {
  const workstation = machine();
  const git = (cwd: string, ...arguments_: string[]) => { const run = spawnSync("git", ["-c", "user.email=t@example.com", "-c", "user.name=t", ...arguments_], { cwd, encoding: "utf8" }); assert.equal(run.status, 0, run.stderr); };
  git(workstation.clones.alpha, "init", "-q", "-b", "main");
  git(workstation.clones.alpha, "commit", "-q", "--allow-empty", "-m", "first");
  const worktree = join(workstation.root, "reviews", "reviewer-7");
  git(workstation.clones.alpha, "worktree", "add", "-q", "--detach", worktree);
  assert.equal(await cloneRootOf(worktree, gitExec), canonicalPath(workstation.clones.alpha));
  const seam = codexTrustSeam({ ...workstation.seams, execAsync: gitExec, log: () => undefined });
  assert.equal(await seam.rootOf(worktree), canonicalPath(workstation.clones.alpha));
  assert.equal(seam.ensure((await seam.rootOf(worktree))!).kind, "added");
  const config = readTrustConfig(workstation.file);
  assert.ok(!("refusal" in config));
  assert.equal(trustLevelOf(config.projects, canonicalPath(workstation.clones.alpha)), "trusted");
});

test("a folder that is no git checkout, and a bare repository, have no clone root", async () => {
  const workstation = machine();
  assert.equal(await cloneRootOf(workstation.root, gitExec), null);
  const bare = join(workstation.root, "bare.git");
  assert.equal(spawnSync("git", ["init", "-q", "--bare", bare]).status, 0);
  assert.equal(await cloneRootOf(bare, gitExec), null);
  assert.equal(await cloneRootOf(workstation.root, async () => ({ status: null, stdout: "", stderr: "git cannot start" })), null);
});
