/**
 * Test support: the comparison's history built with real git, once in a test file.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { fixtureGit } from "../../lib/git/git-fixture.ts";
import { copiedRepository } from "../../lib/test-runs/copied-repository-fixture.ts";
import type { HistoryCommits } from "./index.types.ts";
import { buildHistory, installAt } from "./tool-copy-history.test.support.ts";
import type { UnrelatedFolders } from "./tool-copy-real.test.support.types.ts";

export const real = copiedRepository("tool-copy-contract-", (root) => {
  const { tool } = installAt(join(root, "tool"), "v0.304.1");
  const work = join(root, "work");
  const built = gitHistory(work);
  fixtureGit(tool, "clone", "--quiet", "--bare", work, "repo.git");
  const checkout = cloneAt(root, work);
  const front = checkout("front", built.ahead);
  fixtureGit(front, "tag", "older-than-front", built.old);
  return { tool, ...built, behind: checkout("behind", built.old), front, tagged: checkout("tagged", "v0.304.1"), ...unrelated(root) };
});

/** The history, made with git in the new folder `work`. */
function gitHistory(work: string): HistoryCommits {
  mkdirSync(work);
  const git = (...arguments_: string[]) => fixtureGit(work, ...arguments_).trim();
  git("init", "--quiet", "--initial-branch=main");
  return buildHistory(work, {
    commit: (message) => (git("add", "-A"), git("commit", "--quiet", "-m", message), git("rev-parse", "HEAD")),
    branch: (name) => void git("checkout", "--quiet", "-b", name),
    tag: (name) => void git("tag", name),
    checkout: (name) => void git("checkout", "--quiet", name),
  });
}

/** A clone of `work` under `root`, named `name`, detached at `at`. */
const cloneAt = (root: string, work: string) => (name: string, at: string): string => {
  const path = join(root, name);
  fixtureGit(root, "clone", "--quiet", work, path);
  fixtureGit(path, "checkout", "--quiet", "--detach", at);
  return path;
};

/** Under `root`, a folder that is no checkout, and a checkout of another history. */
function unrelated(root: string): UnrelatedFolders {
  const [plain, stranger] = [join(root, "plain"), join(root, "stranger")];
  mkdirSync(plain);
  mkdirSync(stranger);
  fixtureGit(stranger, "init", "--quiet", "--initial-branch=main");
  writeFileSync(join(stranger, "a"), "x");
  fixtureGit(stranger, "add", "-A");
  fixtureGit(stranger, "commit", "--quiet", "-m", "elsewhere");
  return { plain, stranger };
}
