// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every command here is `git`, in a throwaway repository this test creates and deletes.
/**
 * THE CONTRACT OF `claim-git-memory.test.support.ts`: one list of commands, asked in order of a real clone and of the in-memory one, and answered alike.
 * The repository is built once; the list reads it, then changes it and reads it again.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sandboxGitEnv as sandboxGitEnvironment } from "../lib/git-env.ts";
import { memoryClaimGit } from "./claim-git-memory.test.support.ts";
import type { Git, GitFailure } from "./claim-git.e2e.types.ts";

const TEMP = tmpdir();
const SCRATCH = realpathSync(mkdtempSync(join(TEMP, "claim-git-contract-")));
after(() => rmSync(SCRATCH, { recursive: true, force: true }));

const real: Git = (cwd, ...commandArguments) => execFileSync("git", commandArguments, { cwd, encoding: "utf8", env: sandboxGitEnvironment(), stdio: ["ignore", "pipe", "pipe"] });

function realClone(directory: string): void {
  const origin = `${directory}-origin.git`;
  real(SCRATCH, "init", "--quiet", "--bare", "--initial-branch=main", origin);
  real(SCRATCH, "clone", "--quiet", origin, directory);
  for (const [key, value] of [["user.name", "t"], ["user.email", "t@t"]]) real(directory, "config", key!, value!);
  writeFileSync(join(directory, "f.txt"), "one\n");
  real(directory, "add", "f.txt");
  real(directory, "commit", "--quiet", "-m", "one");
  real(directory, "push", "--quiet", "origin", "main");
}

/** A step is asked in the clone (`.`) or in the tree the steps make (`tree`). The last ones are the headless pilot's: `-B` over a branch that is there, a forced removal and the prune after it. */
const STEPS: [where: "." | "tree", ...args: string[]][] = [
  [".", "branch", "agent/old-1"],
  [".", "worktree", "add", "-b", "agent/new-2", "../tree", "origin/main"],
  ["tree", "rev-parse", "--abbrev-ref", "HEAD"],
  ["tree", "symbolic-ref", "--short", "HEAD"],
  ["tree", "status", "--porcelain"],
  [".", "-C", "../tree", "symbolic-ref", "--short", "HEAD"],
  [".", "worktree", "list", "--porcelain"],
  [".", "rev-parse", "--verify", "--quiet", "refs/heads/agent/new-2"],
  [".", "rev-parse", "--verify", "--quiet", "refs/heads/nothing"],
  [".", "merge-base", "--is-ancestor", "refs/heads/agent/old-1", "origin/main"],
  [".", "ls-remote", "--heads", "origin"],
  [".", "ls-remote", "--exit-code", "--heads", "origin", "agent/new-2"],
  ["tree", "commit", "--allow-empty", "--quiet", "-m", "work"],
  [".", "merge-base", "--is-ancestor", "refs/heads/agent/new-2", "origin/main"],
  [".", "merge-base", "--is-ancestor", "refs/heads/agent/new-2", "origin/nothing"],
  [".", "rev-list", "--count", "origin/main..refs/heads/agent/new-2"],
  [".", "for-each-ref", "--merged", "origin/main", "--format=%(refname:short)", "refs/heads"],
  [".", "push", "--quiet", "origin", "agent/new-2"],
  [".", "ls-remote", "--exit-code", "--heads", "origin", "agent/new-2"],
  [".", "fetch", "--quiet", "origin"],
  [".", "worktree", "add", "../again", "agent/new-2"],
  [".", "worktree", "add", "-b", "agent/old-1", "../again", "origin/main"],
  [".", "worktree", "remove", "../tree"],
  [".", "worktree", "list", "--porcelain"],
  [".", "branch", "--list", "agent/new-2"],
  [".", "branch", "-D", "agent/new-2"],
  [".", "branch", "--list", "agent/new-2"],
  [".", "for-each-ref", "--format=%(refname)", "refs/heads"],
  [".", "worktree", "add", "-B", "agent/old-1", "../pilot", "origin/main"],
  [".", "worktree", "remove", "--force", "../pilot"],
  [".", "worktree", "prune"],
  [".", "worktree", "list", "--porcelain"],
];

/**
 * `worktree add` and `branch -D` talk to a person, and nothing of a claim reads what they say: of `commandArguments` like these only success is compared.
 * @param commandArguments the command's arguments
 */
const doesTalkToAPerson = (commandArguments: string[]) => (commandArguments[0] === "worktree" && commandArguments[1] === "add") || commandArguments[1] === "-D";

/**
 * What the steps answer: the output, or the exit status, with the parts that differ between two repositories (object names and the root) named apart.
 * @param git the git that is asked
 * @param directory the clone
 */
function answersOf(git: Git, directory: string): string[] {
  const names = new Map<string, string>();
  const named = (sha: string) => names.get(sha) ?? names.set(sha, `commit-${names.size}`).get(sha)!;
  return STEPS.map(([where, ...commandArguments]) => {
    const said = asked(git, where === "." ? directory : join(directory, "..", "tree"), commandArguments);
    return said.replaceAll(join(directory, ".."), "<root>").replaceAll(/\b[0-9a-f]{40}\b/g, named);
  });
}

function asked(git: Git, cwd: string, commandArguments: string[]): string {
  try {
    const out = git(cwd, ...commandArguments).trim();
    return doesTalkToAPerson(commandArguments) ? "" : out;
  } catch (error) {
    return `exit ${(error as GitFailure).status}`;
  }
}

test("the in-memory git answers every command of a claim as git does", () => {
  const realDirectory = join(SCRATCH, "real", "checkout");
  const memoryDirectory = join(SCRATCH, "memory", "checkout");
  mkdirSync(join(SCRATCH, "real"));
  realClone(realDirectory);
  const memory = memoryClaimGit();
  memory.clone(memoryDirectory, { "f.txt": "one\n" });

  const want = answersOf(real, realDirectory);
  const got = answersOf(memory.git, memoryDirectory);
  for (const [index, step] of STEPS.entries()) assert.equal(got[index], want[index], step.join(" "));
});

test("it refuses a command it does not know, by name", () => {
  const memory = memoryClaimGit();
  memory.clone(join(SCRATCH, "refusal"), {});
  assert.throws(() => memory.git(join(SCRATCH, "refusal"), "rebase", "main"), /does not know `git rebase main`/);
});
