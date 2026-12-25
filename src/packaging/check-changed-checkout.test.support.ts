/**
 * Test support: a tree of files, and a checkout of it whose git is answered from memory. What it answers is held to git in `plan-git.e2e.test.ts`.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { MemoryRepository } from "../lib/memory-repository.test.support.ts";
import { temporaryDirectory } from "../lib/tmp-fixture.ts";
import { changedSince, mergeBaseOf, planChecksIn, readTree, type CheckPlan } from "../../scripts/check-plan.ts";
import type { PlanGit } from "../../scripts/plan-git.ts";
import { memoryPlanGit } from "./plan-git-memory.test.support.ts";

export type Tree = Record<string, string>;
export type Checkout = { root: string; git: PlanGit };

/** A repository in memory holding `files` on `main`, with a `feature` branch checked out. */
export function repository(files: Tree): Checkout {
  const root = writeTree(files);
  const held = new MemoryRepository(root);
  held.commit("base");
  held.branch("feature");
  return { root, git: memoryPlanGit(held) };
}

/** Write `files` under a new temporary directory and return it. */
export function writeTree(files: Tree): string {
  const root = temporaryDirectory("check-changed-tree-");
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

/** The plan for the change since `main` in the checkout at `root`, asking `git`. */
export function planSinceMain({ root, git }: Checkout): CheckPlan {
  const base = mergeBaseOf(root, "main", { git });
  return planChecksIn(readTree(root, git), base, changedSince(root, base, git));
}
