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
import { fixtureGit } from "../lib/git-fixture.ts";
import { memoryClaimGit } from "./claim-git-memory.test.support.ts";

const SCRATCH = realpathSync(mkdtempSync(join(tmpdir(), "claim-git-history-")));
after(() => rmSync(SCRATCH, { recursive: true, force: true }));

type Git = (cwd: string, ...args: string[]) => string;

/** A step is a command asked in the clone, or a file written in it. `OTHER` is a commit pushed to origin's `main` from elsewhere. */
type Step = string[] | { write: string; text: string };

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

type Asked = { git: Git; dir: string; named: (sha: string) => string };

/** Of these only success is compared: git says them to a person. */
const TALKS = new Set(["merge", "worktree", "checkout", "commit", "reset"]);

function answersOf(git: Git, dir: string): string[] {
  const names = new Map<string, string>();
  const named = (sha: string) => names.get(sha) ?? names.set(sha, `commit-${names.size}`).get(sha)!;
  return STEPS.map((step) => answerOf({ git, dir, named }, step));
}

function answerOf({ git, dir, named }: Asked, step: Step): string {
  if (!Array.isArray(step)) return (writeFileSync(join(dir, step.write), step.text), "");
  return saidBy({ git, dir, named }, step);
}

function saidBy({ git, dir, named }: Asked, step: string[]): string {
  try {
    const out = git(dir, ...step).trim();
    return TALKS.has(step[0]!) ? "" : out.replace(/\b[0-9a-f]{40}\b/g, named);
  } catch (error) {
    return `exit ${(error as { status?: number }).status}`;
  }
}

function realClone(dir: string): void {
  const origin = `${dir}-origin.git`;
  fixtureGit(SCRATCH, "init", "--quiet", "--bare", "--initial-branch=main", origin);
  fixtureGit(SCRATCH, "clone", "--quiet", origin, dir);
  writeFileSync(join(dir, "f.txt"), "one\n");
  fixtureGit(dir, "add", "f.txt");
  fixtureGit(dir, "commit", "--quiet", "-m", "one");
  fixtureGit(dir, "push", "--quiet", "origin", "main");
}

test("the in-memory git answers every command of a merge and a carry as git does", () => {
  const realDir = join(SCRATCH, "real", "checkout");
  const memoryDir = join(SCRATCH, "memory", "checkout");
  mkdirSync(join(SCRATCH, "real"));
  realClone(realDir);
  const memory = memoryClaimGit();
  memory.clone(memoryDir, { "f.txt": "one\n" });

  const want = answersOf(fixtureGit as Git, realDir);
  const got = answersOf(memory.git, memoryDir);
  for (const [index, step] of STEPS.entries()) assert.equal(got[index], want[index], `${index} ${JSON.stringify(step)}`);
});
