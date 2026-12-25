// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- the only `gh` is a stub on PATH under a scratch HOME; nothing here reaches the real one
/**
 * The programs `drain-claim.e2e.test.ts` starts: a copy of the `row-claim` CLI as a one-commit repository, one run of it, and the writer the teardown control races.
 */
import { mkdtempSync, mkdirSync, rmSync, existsSync, writeFileSync, chmodSync, readdirSync } from "node:fs";
import assert from "node:assert/strict";
import { spawn, spawnSync, execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { stateEntryPath } from "../../host/host-config.ts";
import { sandboxGitEnvironment } from "../../lib/git-env.ts";
import { copyToolAndProject, importClosure, toolFile, sparePathsFrom, SESSIONS_JSON, DRAINED_SESSIONS_TEXT } from "./drain-roster-fixture.ts";

const ROW_CLAIM_ENTRY = fileURLToPath(new URL("../../row-claim.ts", import.meta.url));
const GH_READY_ROW = `#!/bin/sh
case "$*" in
  *"api repos/"*"/issues/"*"/"*) exit 1 ;;
  *"api repos/"*"/issues/"*) printf '%s' '{"number":2324,"title":"A row","state":"open","labels":[{"name":"ready"}]}' ;;
  *) exit 1 ;;
esac
`;

const TEARDOWN_ATTEMPTS = 20;
const TEARDOWN_PAUSE_MS = 100;

/**
 * Drives `row-claim.ts claim` itself, since an injected seam is what a deleted call goes around; with no ledger the drain stays in force.
 * CI's clone is refused by the launch gate, so the launch reason is set.
 * @param session the session that claims the row
 */
export function claimProcess(session: string) {
  const dir = mkdtempSync(join(tmpdir(), "row-claim-drain-"));
  try {
    return runClaimCli(dir, session);
  } finally {
    removeFixture(dir);
  }
}

function runClaimCli(dir: string, session: string) {
  writeStubGh(dir);
  const { entry, env } = copyClosureAsRepo(join(dir, "checkout"));
  return spawnSync(process.execPath, [entry, "claim", "2324", `--session=${session}`], {
    encoding: "utf8",
    env: { ...sandboxGitEnvironment(), ...env, HOME: dir, PATH: `${dir}:${process.env.PATH ?? ""}`, A11Y_POLICY_LAUNCH_REASON: "#2324 drives the CLI" },
  });
}

/**
 * A `gh` that answers the row's read and refuses every other call.
 * @param dir the directory the stub is written into
 */
export function writeStubGh(dir: string): void {
  writeFileSync(join(dir, "gh"), GH_READY_ROW);
  chmodSync(join(dir, "gh"), 0o755);
}

/**
 * The cycle ledger of the host whose `HOME` is `dir`.
 * @param dir the host's home
 * @param ledger the ledger's text
 */
export function writeCycleLedger(dir: string, ledger: string): void {
  const host = { home: dir, host: {}, env: {} };
  mkdirSync(stateEntryPath("", host), { recursive: true });
  writeFileSync(sparePathsFrom(stateEntryPath("wake-ledger", host)).cycles, ledger);
}

/**
 * Copies the entry's import closure, the rule directory and `sessions.json` into `copyRoot`, as an up-to-date repo.
 * The copy is of the working tree, so a mutation made there is the one under test, and it is a one-commit repo whose `origin/main` is that commit, since CI's clone has none and the CLI refuses when it cannot tell whether its rule is current.
 * The rule directory is reached by a string `localImports` cannot read.
 * `git commit` forks a detached maintenance child once a repo holds 100 loose objects, so the copy's repo never auto-maintains.
 * @param copyRoot the directory to copy into
 */
export function copyClosureAsRepo(copyRoot: string): { entry: string; env: Record<string, string> } {
  const rules = readdirSync(toolFile("src/row-claim")).map((name) => toolFile(`src/row-claim/${name}`));
  const copy = copyToolAndProject(ROW_CLAIM_ENTRY, importClosure(ROW_CLAIM_ENTRY, rules), copyRoot);
  commitAsUpToDate(copyRoot);
  return copy;
}

/**
 * Writes the drained roster into the copy and makes it a one-commit repository whose `origin/main` is that commit.
 * @param copyRoot the copy's directory
 */
function commitAsUpToDate(copyRoot: string): void {
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args],
    { cwd: copyRoot, env: sandboxGitEnvironment(), stdio: "pipe" });
  mkdirSync(join(copyRoot, dirname(SESSIONS_JSON)), { recursive: true });
  writeFileSync(join(copyRoot, SESSIONS_JSON), DRAINED_SESSIONS_TEXT);
  git("init", "--quiet");
  git("config", "maintenance.auto", "false");
  git("config", "gc.auto", "0");
  git("add", "-A");
  git("commit", "--quiet", "-m", "copy");
  git("update-ref", "refs/remotes/origin/main", "HEAD");
}

/**
 * Retries the whole removal while something is still writing: `rmSync`'s own `maxRetries` re-runs the `rmdir` without emptying the directory, so only a new removal sees an entry created after the scan. Without that retry a bare `rmSync` throws ENOTEMPTY while a writer is inside.
 * @param dir the fixture directory to remove
 */
export function removeFixture(dir: string): void {
  for (let attempt = 1; ; attempt++) {
    if (removeOnce(dir, attempt)) return;
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, TEARDOWN_PAUSE_MS);
  }
}

function removeOnce(dir: string, attempt: number): boolean {
  try {
    rmSync(dir, { recursive: true, force: true });
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOTEMPTY" || attempt === TEARDOWN_ATTEMPTS) throw error;
    return false;
  }
}

export function startObjectWriter(objects: string) {
  mkdirSync(objects, { recursive: true });
  return spawn(process.execPath, ["-e", GIT_WRITER, objects], { stdio: "ignore" });
}

export function assertTeardownCompletes(dir: string, objects: string): void {
  for (const deadline = Date.now() + 5000; readdirSync(objects).length === 0; ) {
    assert.ok(Date.now() < deadline, "the writer never started, so this control would prove nothing");
  }
  removeFixture(dir);
  assert.equal(existsSync(dir), false, "the fixture is gone although a writer was inside it when removal began");
}

/**
 * The writer keeps creating files under the fixture's `.git` for a while, the shape of the detached maintenance child without depending on git's threshold.
 * Its sub-directories are made without `recursive`, which would re-create the fixture after the removal under test had finished.
 */
const GIT_WRITER = `
  const { writeFileSync, mkdirSync } = require("node:fs");
  const dir = process.argv[1];
  const until = Date.now() + 600;
  for (let i = 0; Date.now() < until; i++) {
    try {
      try { mkdirSync(dir + "/d" + (i % 7)); } catch (error) { if (error.code !== "EEXIST") throw error; }
      writeFileSync(dir + "/d" + (i % 7) + "/w" + i, "x");
    } catch (error) { process.exit(0); }
  }
`;

/**
 * What `git config --get` says of `key` in the repository at `cwd`.
 * @param cwd the repository
 * @param key the setting's name
 */
export function gitConfigOf(cwd: string, key: string): string {
  return execFileSync("git", ["config", "--get", key], { cwd, env: sandboxGitEnvironment(), encoding: "utf8" }).trim();
}
