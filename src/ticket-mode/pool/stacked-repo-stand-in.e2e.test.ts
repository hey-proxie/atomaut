/**
 * The stacked repository stand-in is held to real git: one list of steps, run on the repositories of a stacked run and on the stand-in, must answer the same. The pool's stack tests in
 * `blocker-pulls-and-stacked-runs.test.ts` run on the stand-in.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Git } from "../worktree-ready/index.types.ts";
import { defaultGit } from "../worktree-ready/worktree.ts";
import { moveBlockerOn, stackedRepository } from "./pull-and-reviewer-fixture.test.support.ts";
import { stackedRepoStandIn } from "./stacked-repo-stand-in.test.support.ts";

type Side = Readonly<{ git: Git; cwd: string; moveBlocker: (file: string, text: string) => unknown }>;
/** A command, run for what it answers (`read`) or only for whether it succeeds (`run`), or a push of the blocker's worker. */
type Step = readonly ["read" | "run", ...string[]] | readonly ["blocker", string, string];

const MERGE = ["run", "-c", "user.name=t", "-c", "user.email=t@example.invalid", "merge", "--no-edit", "origin/nbf-1-fit"] as const;
const FETCH = ["run", "fetch", "--quiet", "origin", "nbf-1-fit"] as const;
const BLOCKER_IN_HEAD = ["run", "merge-base", "--is-ancestor", "origin/nbf-1-fit", "HEAD"] as const;
const HEAD = ["read", "rev-parse", "HEAD"] as const;

const STEPS: readonly Step[] = [
  ["read", "ls-remote", "origin", "refs/heads/nbf-1-fit"], HEAD, BLOCKER_IN_HEAD,
  ["blocker", "blocker.txt", "one\ntwo\n"], FETCH, ["read", "rev-parse", "origin/nbf-1-fit"], BLOCKER_IN_HEAD, MERGE, HEAD, BLOCKER_IN_HEAD,
  ["run", "push", "origin", "HEAD:nbf-2"], ["read", "ls-remote", "origin", "refs/heads/nbf-2"],
  ["blocker", "ticket.txt", "theirs\n"], FETCH, MERGE, ["read", "diff", "--name-only", "--diff-filter=U"], ["run", "merge", "--abort"], ["read", "status", "--porcelain"], HEAD,
  ["run", "reset", "--hard", "origin/nbf-1-fit"], HEAD,
  ["run", "push", "-q", "origin", "--delete", "nbf-1-fit"], ["read", "ls-remote", "origin", "refs/heads/nbf-1-fit"], FETCH,
];

/**
 * Every step's answer, with each commit named by the order it was first seen in, as the two sides name their commits differently.
 *
 * @param side the repositories the steps are run on
 */
async function answers(side: Side): Promise<string[]> {
  const seen: string[] = [];
  const all: string[] = [];
  for (const step of STEPS) all.push(await answer(side, step));
  return all.map((each) => each.replace(/\b[0-9a-z]{40}\b/g, (sha) => `commit ${seen.includes(sha) ? seen.indexOf(sha) : seen.push(sha) - 1}`));
}

async function answer({ git, cwd, moveBlocker }: Side, step: Step): Promise<string> {
  const [kind, ...args] = step;
  if (kind === "blocker") return `moved ${String(moveBlocker(args[0]!, args[1]!))}`;
  return said(git(cwd, args), kind);
}

async function said(running: ReturnType<Git>, kind: "read" | "run"): Promise<string> {
  try {
    const stdout = await running;
    return kind === "read" ? `ok ${String(stdout).trim()}` : "ok";
  } catch {
    return "refused";
  }
}

test("the stacked repository stand-in answers a stack's commands as real git does", async () => {
  const { clone, worktree } = stackedRepository("stack-contract-");
  const repo = stackedRepoStandIn();
  const real = await answers({ git: defaultGit, cwd: worktree, moveBlocker: moveBlockerOn(clone) });
  assert.deepEqual(await answers({ git: repo.git, cwd: worktree, moveBlocker: repo.moveBlocker }), real);
});
