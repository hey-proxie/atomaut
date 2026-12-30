/** The fixtures the tests of `row-claim-existing-branch.test.ts` share with the tests moved out of it. */

import { mkdtempSync, rmSync,writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";

import { substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { fakeRow } from "../../plugins/fakes/code-host-rows.ts";
import { REPO } from "../../project/project-identity.ts";
import type { ClaimTreeDependencies } from "../../row-claim.types.ts";
import { memoryClaimGit } from "../../row-claim/claim-git-memory.test.support.ts";
import { claimWithWorktree } from "../../row-claim/claim-writes/worktree-claim.ts";
import type { BranchSeed, ClaimInOptions, ScratchAct } from "./row-claim-existing-branch.types.ts";

export const ROW = 1285;

export const SESSION = "worker-agent-org-1285";

export const OWN = "agent/a-row-s-own-agent-org-1285";

export const memory = memoryClaimGit();

export const git = memory.git;

/**
 * A local branch one commit ahead of origin/main, pushed to origin when `push` says so; the checkout is left on main.
 * @param fx the scratch repository from `repository()`
 * @param name the branch to create
 * @param options what the branch is made with
 * @param options.push whether the branch is pushed to origin
 */
export function seedBranch(fx: ReturnType<typeof repository>, name: string, { push }: BranchSeed): string {
  git(fx.checkout, "checkout", "--quiet", "-b", name);
  writeFileSync(resolve(fx.checkout, "work.txt"), `work on ${name}\n`);
  git(fx.checkout, "add", "work.txt");
  git(fx.checkout, "commit", "--quiet", "-m", `work on ${name}`);
  const tip = git(fx.checkout, "rev-parse", "HEAD").trim();
  if (push) git(fx.checkout, "push", "--quiet", "origin", name);
  git(fx.checkout, "checkout", "--quiet", "main");
  return tip;
}

/** A checkout with an origin holding `main`, and a tree path beside it that the claim may create. */
export function repository() {
  const directory = mkdtempSync(resolve(tmpdir(), "row-claim-existing-"));
  const checkout = resolve(directory, "checkout");
  memory.clone(checkout, { "package.json": "{\"name\":\"probe\",\"version\":\"0.0.0\"}\n" });
  return { dir: directory, checkout, tree: resolve(directory, "wt-1285") };
}

/**
 * Claims row 1285 in `fx`'s checkout on `branch`; `order` records each call that would write.
 * @param fx the scratch repository from `repository()`
 * @param options what the claim is made with
 * @param options.branch the branch the new tree is put on
 * @param options.records the claim records the fake code host holds, oldest first
 * @param options.order collects `claim` each time the claim is asked
 * @param options.lose makes the claim lose, so the tree is removed and the branch kept
 */
export function claimIn(fx: ReturnType<typeof repository>, { branch, records, order = [] as string[], lose = false }: ClaimInOptions) {
  const claim = ((_n: number, _s: string, dependencies: ClaimTreeDependencies) => {
    order.push("claim");
    return lose ? { claimed: false, reason: "another session took the row" } : { claimed: true, statusMoved: true, seen: dependencies.worktree };
  }) as never;
  return claimWithWorktree(ROW, SESSION, {
    branch, worktree: fx.tree, clone: fx.checkout, claim, run: runWith(records),
    exists: () => false, stamp: () => {}, exec: () => "",
  });
}

/**
 * The `git` of the scratch checkout, and the fake code host holding the claim records in `records`, oldest first, as the comments of the rows the branch names (A11-160, step 7: the comments are read
 * through the code host). The branch, the worktree and the origin are the in-memory git's.
 */
export function runWith(records: string[]) {
  const host = createFakeCodeHost();
  host.rowsWorld.repo = REPO;
  for (const number of [ROW, 999]) {
    host.rowsWorld.rows.set(number, fakeRow(host.rowsWorld, number, { comments: records.map((body, id) => ({ id: id + 1, body, createdAt: "2026-10-04T10:00:00Z" })) }));
  }
  substituteCodeHost(host);
  return guardedRun;
}

/**
 * The run a claim makes in the scratch checkout, which refuses `gh`, since GitHub is the code host's.
 * @param command the program the claim runs
 * @param arguments_ the arguments it runs the program with
 */
export function guardedRun(command: string, arguments_: string[]): string {
  if (command === "gh") throw new Error("a claim reached `gh` through its run: GitHub is the code host's");
  return memory.run(process.cwd())(command, arguments_);
}

/**
 * Runs `act` in a fresh scratch repository, which is removed afterwards even when `act` throws.
 * @param act the steps of one test, given the repository
 */
export function inScratchRepository(act: ScratchAct): void {
  const fx = repository();
  try { act(fx); } finally { rmSync(fx.dir, { recursive: true, force: true }); }
}
