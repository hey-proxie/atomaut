/**
 * The stacked repository stand-in is held to real git: one list of steps, run on the repositories of a stacked run and on the stand-in, must answer the same. The pool's stack tests in
 * `blocker-pulls-and-stacked-runs.test.ts` run on the stand-in.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import type { Git } from "../../worktree-ready/index.types.ts";
import { defaultGit } from "../../worktree-ready/worktree.ts";
import { moveBlockerOn, stackedRepository } from "./pull-and-reviewer-fixture/stacked-repositories.test.support.ts";
import type { StackSide, Step } from "./stacked-repo-stand-in.e2e.types.ts";
import { stackedRepositoryStandIn } from "./stacked-repository-stand-in.test.support.ts";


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
async function answers(side: StackSide): Promise<string[]> {
  const seen: string[] = [];
  const all: string[] = [];
  for (const step of STEPS) all.push(await answer(side, step));
  return all.map((each) => each.replaceAll(/\b[0-9a-z]{40}\b/g, (sha) => {
    if (!seen.includes(sha)) seen.push(sha);
    return `commit ${seen.indexOf(sha)}`;
  }));
}

async function answer({ git, cwd, moveBlocker }: StackSide, step: Step): Promise<string> {
  const [kind, ...arguments_] = step;
  if (kind === "blocker") return `moved ${String(moveBlocker(arguments_[0], arguments_[1]))}`;
  return said(git(cwd, arguments_), kind);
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
  const repository = stackedRepositoryStandIn();
  const real = await answers({ git: defaultGit, cwd: worktree, moveBlocker: moveBlockerOn(clone) });
  assert.deepEqual(await answers({ git: repository.git, cwd: worktree, moveBlocker: repository.moveBlocker }), real);
});
