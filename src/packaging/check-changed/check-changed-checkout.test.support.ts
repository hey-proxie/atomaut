/**
 * Test support: a tree of files, and a checkout of it whose git is answered from memory. What it answers is held to git in `plan-git.e2e.test.ts`.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { changedSince, type CheckPlan, mergeBaseOf, planChecksIn, readTree } from "../../../scripts/check-changed/check-plan-program.ts";
import { MemoryRepository } from "../../lib/git/memory-repository.test.support.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { memoryPlanGit } from "../plan-git/plan-git-memory.test.support.ts";
import type { Checkout, Tree } from "./check-changed-checkout.test.support.types.ts";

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
  const base = mergeBaseOf(root, { base: "main", git });
  return planChecksIn(readTree(root, git), base, changedSince(root, base, git));
}
