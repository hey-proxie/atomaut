// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- `unpark-satisfied.ts` reaches GitHub only through the `UnparkIo` it is given or the code host's rows; every one this file builds is a fake over an in-memory world, so nothing here writes a row (a11ign/a11ign#4050) a11ign/a11ign#4050: a parked row whose EVERY condition is true is un-parked on the tick, to `ready` or to `backlog` + `answer:product-manager`.
import assert from "node:assert/strict";
import type { ProcessRedirect, PromotionFixture, PromotionSeams, WorktreeFixture } from "./owned-worktree.types.ts";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { sandboxGitEnvironment } from "../lib/git-environment.ts";
import { temporaryDirectoryForFile } from "../lib/temporary-fixture.ts";
import * as unpark from "../queue/unpark-satisfied.ts";
import { githubIo } from "../queue/unpark-satisfied.ts";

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

/**
 * The tick's promotion of row 1 with the primary checkout as the tick's working directory. Returns what the promotion said and what the process wrote to stderr (the which-worktree log line).
 * @param fx the fixture of the promotion
 * @param fx.primary the primary checkout the tick runs in
 * @param fx.fakeBin the directory holding the fake `gh`
 * @param dependencies the seams of the promotion
 * @param dependencies.worktree returns the tick's owned worktree
 */
function promoteFromPrimary(fx: PromotionFixture, dependencies?: PromotionSeams) {
  const logged: string[] = [];
  const was = redirectFromPrimary(fx, logged);
  try {
    const answer = githubIo(() => "", dependencies).promote(1);
    return { answer, logged: logged.join("") };
  } catch (error) {
    return { answer: { thrown: Error.isError(error) ? error.message : String(error) }, logged: logged.join("") };
  } finally {
    restoreRun(was);
  }
}

/**
 * Runs from the primary checkout with the fake `gh` first on PATH and stderr kept in `logged`; returns what it was before.
 * @param fx the fixture of the promotion
 * @param fx.primary the primary checkout the process runs in
 * @param fx.fakeBin the directory holding the fake `gh`
 * @param logged the array the stderr text is appended to
 */
function redirectFromPrimary(fx: PromotionFixture, logged: string[]) {
  const was = { cwd: process.cwd(), path: process.env.PATH, write: process.stderr.write };
  process.chdir(fx.primary);
  process.env.PATH = `${fx.fakeBin}:${was.path}`;
  process.stderr.write = (((chunk: string) => { logged.push(chunk); return true; }) as any);
  return was;
}

function restoreRun(was: ProcessRedirect) {
  process.stderr.write = was.write;
  process.env.PATH = was.path;
  process.chdir(was.cwd);
}

/** The commit a linked worktree at `directory` has checked out detached, read from the files git keeps. */
const headOf = (directory: string) => {
  const gitDirectory = readFileSync(join(directory, ".git"), "utf8").replace("gitdir: ", "").trim();
  return readFileSync(join(gitDirectory, "HEAD"), "utf8").trim();
};

/** One repository for the file: the cases run in order, and only the last one dirties the tick's tree. */
const fx = fixture();

test("(#4202) CONTROL: row-file launched from a checkout whose .git is a directory is refused -- the guard stays, and the refusal is what the tick met", () => {
  const ran = (() => { try { execFileSync(process.execPath, [new URL("../commands/row-file-cli.ts", import.meta.url).pathname, "--promote=1", "--session=work-gate"], { cwd: fx.primary, encoding: "utf8", stdio: "pipe" }); return ""; } catch (error) { return String((error as any).stderr); } })();
  assert.match(ran, /REFUSED -- launched from .*which is not a linked worktree: its \.git is a directory/, "the primary-checkout fixture is the real refused shape");
});

test("(#4202) the tick's promotion, launched from a primary checkout, is run from a linked worktree it owns -- and is not refused for where it ran", () => {
  const { answer, logged } = promoteFromPrimary(fx, { worktree: () => (unpark.tickWorktree?.({ codeDir: fx.primary }) ?? { refusal: "tickWorktree is not exported" }) });
  const said = JSON.stringify(answer);
  assert.doesNotMatch(said, /not a linked worktree/, `the promotion was refused for the place it ran: ${said}`);
  const owned = join(fx.root, "role-work-gate");
  assert.ok(logged.includes(`runs from the tick's worktree ${owned}`), `the log names the worktree that ran the script: ${logged}`);
  assert.match(readFileSync(join(owned, ".git"), "utf8"), /gitdir: .*worktrees/, "the owned tree is a LINKED worktree (its .git is a file pointing into the primary)");
});

test("(#4202) the owned worktree is created once, reused, moved to HEAD, and a directory that is not a worktree is never touched", () => {
  const first = unpark.tickWorktree({ codeDir: fx.primary });
  assert.deepEqual(first, { dir: join(fx.root, "role-work-gate") });
  writeFileSync(join(fx.primary, "g.txt"), "y\n");
  git(["add", "g.txt"], fx.primary);
  git(["commit", "-q", "-m", "two"], fx.primary);
  assert.deepEqual(unpark.tickWorktree({ codeDir: fx.primary }), first, "a second call reuses it");
  assert.equal(headOf(first.dir), readFileSync(join(fx.primary, ".git/refs/heads/main"), "utf8").trim(), "a detached clean tree follows the checkout's HEAD");
  rmSync(first.dir, { recursive: true });
  assert.deepEqual(unpark.tickWorktree({ codeDir: fx.primary }), first, "STALE: a registration whose directory is gone is pruned and the tree made again");
  rmSync(first.dir, { recursive: true });
  git(["worktree", "prune"], fx.primary);
  mkdirSync(first.dir);
  writeFileSync(join(first.dir, "mine.txt"), "not yours\n");
  const refused = unpark.tickWorktree({ codeDir: fx.primary });
  assert.match((refused as any).refusal, /exists and is not a worktree of/);
  assert.equal(readFileSync(join(first.dir, "mine.txt"), "utf8"), "not yours\n", "the foreign directory was left alone");
});
