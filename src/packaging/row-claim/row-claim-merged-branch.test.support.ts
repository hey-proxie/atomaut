/** The fixtures the tests of `row-claim-merged-branch.test.ts` share with the tests moved out of it. */

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { substituteCodeHost } from "../../plugins/active.ts";
import { createFakeCodeHost } from "../../plugins/fakes/code-host.ts";
import { fakeRow } from "../../plugins/fakes/code-host-rows.ts";
import { REPO } from "../../project/project-identity.ts";
import { memoryClaimGit } from "../../row-claim/claim-git-memory.test.support.ts";
import type { Probe,ProbeBody } from "./row-claim-merged-branch.types.ts";

export const ROW = 9;

export const memory = memoryClaimGit();

export const CELLS = {
  mergedFree: `agent/merged-free-${ROW}`,
  mergedHeld: `agent/merged-held-${ROW}`,
  unmergedFree: `agent/unmerged-free-${ROW}`,
  unmergedHeld: `agent/unmerged-held-${ROW}`,
};

/**
 * Runs `body` on a fresh probe, and removes the probe's directory afterwards whatever `body` does.
 * @param body the checks to run on the probe
 */
export function withProbe(body: ProbeBody): void {
  const probe = makeProbe();
  try {
    body(probe);
  } finally {
    rmSync(probe.dir, { recursive: true, force: true });
  }
}

/** A bare origin holding main (two commits), and a clone with the four branches, its own checkout detached so `main` is not a fifth branch. */
export function makeProbe(): Probe {
  codeHostHoldingTheRow();
  const directory = mkdtempSync(join(tmpdir(), "merged-branch-"));
  const clone = join(directory, "clone");
  memory.clone(clone, {});
  seedBranches(clone);
  const heldTrees = holdInTrees(directory, clone);
  const run = memory.run(clone);
  return { clone, dir: directory, run, git: (...commandArguments) => memory.git(clone, ...commandArguments), heldTrees };
}

/** @param clone the clone, which gets main's two commits, two merged branches and two unmerged ones */
function seedBranches(clone: string) {
  commitFile(clone, "first");
  memory.git(clone, "branch", CELLS.mergedFree);
  memory.git(clone, "branch", CELLS.mergedHeld);
  commitFile(clone, "second");
  memory.git(clone, "push", "--quiet", "origin", "main");
  for (const unmerged of [CELLS.unmergedFree, CELLS.unmergedHeld]) commitOnNewBranch(clone, unmerged);
}

/**
 * @param clone the clone to commit in
 * @param message the commit's message, and the file's new text
 */
function commitFile(clone: string, message: string) {
  writeFileSync(join(clone, "f.txt"), `${message}\n`);
  memory.git(clone, "add", "f.txt");
  memory.git(clone, "commit", "--quiet", "-m", message);
}

/**
 * @param clone the clone to commit in
 * @param branch the branch made off main, with one commit
 */
function commitOnNewBranch(clone: string, branch: string) {
  memory.git(clone, "switch", "--quiet", "-c", branch);
  commitFile(clone, `work on ${branch}`);
  memory.git(clone, "switch", "--quiet", "main");
}

/**
 * @param directory the directory the trees are made in
 * @param clone the clone, left detached and without `main`
 * @returns the trees that hold the two held branches
 */
function holdInTrees(directory: string, clone: string) {
  const heldTrees = [CELLS.mergedHeld, CELLS.unmergedHeld].map((branch) => {
    const tree = join(directory, `tree-${branch.split("/", 2)[1]}`);
    memory.git(clone, "worktree", "add", "--quiet", tree, branch);
    return tree;
  });
  memory.git(clone, "switch", "--quiet", "--detach");
  memory.git(clone, "branch", "-D", "main");
  return heldTrees;
}

/** The code host holds row 9 with no claim record on it, which is what `branchOwnerText` reads to say who owns a branch. */
export function codeHostHoldingTheRow() {
  const host = createFakeCodeHost();
  host.rowsWorld.repo = REPO;
  host.rowsWorld.rows.set(ROW, fakeRow(host.rowsWorld, ROW, { title: "A row" }));
  substituteCodeHost(host);
}
