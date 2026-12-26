// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- every command here is `git`, in a throwaway repository this test creates and deletes.
/**
 * THE CONTRACT OF THE IN-MEMORY GIT for the commands of a merge, a carry and a worktree's history: one list, asked in order of a real clone and of the
 * in-memory one, and answered alike. `claim-git.e2e.test.ts` holds the commands of a claim.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fixtureGit } from "../lib/git/git-fixture.ts";
import { memoryClaimGit } from "./claim-git-memory.test.support.ts";
import type { Asked, GitFailure, Git, Step } from "./claim-git-history.e2e.types.ts";

const TEMP = tmpdir();
const SCRATCH = realpathSync(mkdtempSync(join(TEMP, "claim-git-history-")));
after(() => rmSync(SCRATCH, { recursive: true, force: true }));

const STEPS: Step[] = [
  ["checkout", "-q", "-b", "side"], { write: "f.txt", text: "side\n" }, ["add", "f.txt"], ["commit", "-q", "-m", "side"],
  ["push", "-q", "origin", "HEAD:main"],
  ["checkout", "-q", "main"], { write: "f.txt", text: "main\n" }, ["add", "f.txt"], ["commit", "-q", "-m", "here"],
  ["push", "-q", "origin", "HEAD:main"],
  ["merge", "--ff-only", "--quiet", "side"],
  ["merge", "--no-edit", "side"],
  ["diff", "--name-only", "--diff-filter=U"],
  ["merge", "--abort"],
  ["merge", "--abort"],
  ["status", "--porcelain"],
  ["log", "-1", "--format=%s%n%cn", "HEAD"],
  ["reset", "-q", "--hard", "side"],
  ["log", "-1", "--format=%s", "HEAD"],
  ["update-ref", "refs/agent-org/x", "HEAD"],
  ["rev-parse", "refs/agent-org/x"],
  ["update-ref", "-d", "refs/agent-org/x"],
  ["rev-parse", "--verify", "--quiet", "refs/agent-org/x"],
  ["fetch", "--quiet", "origin", "nothing"],
  ["ls-remote", "--symref", "origin", "HEAD"],
  ["ls-remote", "origin", "refs/heads/main"],
  ["symbolic-ref", "--quiet", "HEAD"],
  ["rev-list", "--count", "HEAD..main"],
  ["cat-file", "-e", "0000000000000000000000000000000000000000^{commit}"],
  ["worktree", "add", "--detach", "../tree", "origin/main"],
  ["symbolic-ref", "--quiet", "HEAD"],
  ["worktree", "add", "-q", "../tree", "side"],
  ["worktree", "remove", "--force", "../tree"],
  ["remote", "set-url", "origin", "/nowhere/gone.git"],
  ["fetch", "--quiet", "origin"],
];

/** Of these only success is compared: git says them to a person. */
const TALKS = new Set(["merge", "worktree", "checkout", "commit", "reset"]);

function answersOf(git: Git, directory: string): string[] {
  const names = new Map<string, string>();
  const named = (sha: string) => names.get(sha) ?? names.set(sha, `commit-${names.size}`).get(sha)!;
  return STEPS.map((step) => answerOf({ git, directory, named }, step));
}

function answerOf({ git, directory, named }: Asked, step: Step): string {
  if (!Array.isArray(step)) return (writeFileSync(join(directory, step.write), step.text), "");
  return saidBy({ git, directory, named }, step);
}

function saidBy({ git, directory, named }: Asked, step: string[]): string {
  try {
    const out = git(directory, ...step).trim();
    return TALKS.has(step[0]!) ? "" : out.replaceAll(/\b[0-9a-f]{40}\b/g, (sha) => named(sha));
  } catch (error) {
    return `exit ${(error as GitFailure).status}`;
  }
}

function realClone(directory: string): void {
  const origin = `${directory}-origin.git`;
  fixtureGit(SCRATCH, "init", "--quiet", "--bare", "--initial-branch=main", origin);
  fixtureGit(SCRATCH, "clone", "--quiet", origin, directory);
  writeFileSync(join(directory, "f.txt"), "one\n");
  fixtureGit(directory, "add", "f.txt");
  fixtureGit(directory, "commit", "--quiet", "-m", "one");
  fixtureGit(directory, "push", "--quiet", "origin", "main");
}

test("the in-memory git answers every command of a merge and a carry as git does", () => {
  const realDirectory = join(SCRATCH, "real", "checkout");
  const memoryDirectory = join(SCRATCH, "memory", "checkout");
  mkdirSync(join(SCRATCH, "real"));
  realClone(realDirectory);
  const memory = memoryClaimGit();
  memory.clone(memoryDirectory, { "f.txt": "one\n" });

  const want = answersOf(fixtureGit as Git, realDirectory);
  const got = answersOf(memory.git, memoryDirectory);
  for (const [index, step] of STEPS.entries()) assert.equal(got[index], want[index], `${index} ${JSON.stringify(step)}`);
});
