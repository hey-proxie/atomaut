/**
 * The carried commits rest on how git answers merge bases, which a fake cannot prove: these run the check over a real repository (HEY-601).
 */
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";

import { fixtureGit } from "../../lib/git/git-fixture.ts";
import { copiedRepository } from "../../lib/test-runs/copied-repository-fixture.ts";
import type { PullState } from "../../plugins/contracts/code-host-rows-facts.types.ts";
import { stackedBaseCheck } from "./stacked-base-check.ts";

const BASE = "admin/a11-1-lower";
const MERGED: PullState[] = [{ number: 7, state: "MERGED" }];

const BUILT = "refs/remotes/origin";

/**
 * A base branch of two steps, and `main` as each way of merging one would leave it: `merged-first`, `merged-second` and `squashed`. The tree's `main` is still `start`.
 * `merged-in` is a tree built on the first step with the second merged in later. All of it is built once, so each case starts few programs.
 */
const repositories = copiedRepository("stacked-base-", (root) => {
  const origin = join(root, "origin.git");
  const lower = join(root, "lower");
  const tree = join(root, "tree");
  fixtureGit(root, "init", "-q", "--bare", "-b", "main", origin);
  fixtureGit(root, "clone", "-q", origin, lower);
  fixtureGit(lower, "commit", "-q", "--allow-empty", "-m", "start");
  fixtureGit(lower, "switch", "-q", "-c", BASE);
  fixtureGit(lower, "commit", "-q", "--allow-empty", "-m", "first");
  fixtureGit(lower, "commit", "-q", "--allow-empty", "-m", "second");
  fixtureGit(lower, "switch", "-q", "-c", "merged-first", "main");
  fixtureGit(lower, "merge", "-q", "--no-ff", `${BASE}~1`);
  fixtureGit(lower, "switch", "-q", "-c", "merged-second");
  fixtureGit(lower, "merge", "-q", "--no-ff", BASE);
  fixtureGit(lower, "switch", "-q", "-c", "squashed", "main");
  fixtureGit(lower, "merge", "-q", "--squash", `${BASE}~1`);
  fixtureGit(lower, "commit", "-q", "--allow-empty", "-m", "squashed");
  fixtureGit(lower, "push", "-q", "origin", "main", BASE, "merged-first", "merged-second", "squashed");
  fixtureGit(root, "clone", "-q", origin, tree);
  fixtureGit(tree, "switch", "-q", "-c", "merged-in", `origin/${BASE}~1`);
  fixtureGit(tree, "commit", "-q", "--allow-empty", "-m", "own work");
  fixtureGit(tree, "merge", "-q", "--no-edit", `origin/${BASE}`);
  const [second, first] = fixtureGit(tree, "rev-parse", `origin/${BASE}`, `origin/${BASE}~1`).trim().split("\n", 2);
  return { tree, first, second };
});

/** Moves the `origin/main` of `tree` to what `merged` left there, as a fetch would, and checks `built` out. */
function stand(tree: string, merged: string, built: string): void {
  fixtureGit(tree, "update-ref", `${BUILT}/main`, `${BUILT}/${merged}`);
  fixtureGit(tree, "checkout", "-q", built);
}

/** The refusal of a create from `tree`, recorded on `sha`, whose merged pull request's head is `head`. */
function refusalOf(tree: string, sha: string, head: string): string | null {
  const git = (commandArguments: string[]) => fixtureGit(tree, ...commandArguments).trim();
  const base = { branch: BASE, sha, pulls: () => MERGED, head: () => ({ ref: BASE, oid: head }) };
  return stackedBaseCheck({ mode: "create", rest: ["--repo", "o/r"], base, git }).refusal;
}

test("HEY-601: a tree built on a pushed second step is refused until that step has merged", () => {
  const { tree, first, second } = repositories();
  stand(tree, "merged-first", second);
  assert.match(refusalOf(tree, second, first) ?? "", new RegExp(`carries ${second}`));
  fixtureGit(tree, "update-ref", `${BUILT}/main`, `${BUILT}/merged-second`);
  assert.equal(refusalOf(tree, second, second), null);
});

test("HEY-601: a tree built on the first step, with the second merged in later, is refused", () => {
  const { tree, first, second } = repositories();
  stand(tree, "merged-first", "merged-in");
  assert.match(refusalOf(tree, first, first) ?? "", new RegExp(`carries ${second}`));
});

test("HEY-601: a squash-merged step passes with its head in the clone, whatever the base branch gained that the tree does not hold", () => {
  const { tree, first } = repositories();
  stand(tree, "squashed", first);
  assert.equal(refusalOf(tree, first, first), null);
});
