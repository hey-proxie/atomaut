// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- real temporary git repositories; nothing reaches the network or `gh`
/**
 * THE CONTRACT of the project checkout's stand-in git: what the alert's reading asks, run against real git and against `memoryCheckoutGit`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copiedRepository } from "../../lib/test-runs/copied-repository-fixture.ts";
import { sandboxGitEnvironment } from "../../lib/git-environment.ts";
import { fixtureGit } from "../../lib/git/git-fixture.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { defaultGit } from "../worktree-ready/worktree.ts";
import { behindOf, isDetached, knownOriginRef } from "./behind.ts";
import { memoryCheckoutGit } from "./checkout-git-memory.test.support.ts";
import type { WorldMaker } from "./checkout-git.types.ts";

const OLDER = 1_700_000_000;
const NEWER = OLDER + 3_600;

/** A detached clone two commits behind its fetched origin, the commits an hour apart. */
const real = copiedRepository("checkout-git-contract-", (root) => {
  const [work, checkout] = [`${root}/work`, `${root}/project`];
  fixtureGit(root, "init", "--quiet", "-b", "main", work);
  commitAt(work, OLDER - 3_600);
  fixtureGit(root, "clone", "--quiet", work, checkout);
  fixtureGit(checkout, "checkout", "--quiet", "--detach", "origin/main");
  for (const at of [OLDER, NEWER]) commitAt(work, at);
  fixtureGit(checkout, "fetch", "--quiet", "origin");
  return { checkout };
});

function commitAt(repository: string, seconds: number): void {
  const environment = { ...sandboxGitEnvironment(), GIT_COMMITTER_DATE: `@${seconds} +0000`, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  execFileSync("git", ["commit", "--quiet", "--allow-empty", "-m", "c"], { cwd: repository, env: environment });
}

const worlds: [string, WorldMaker][] = [
  ["git", () => {
    const { checkout } = real();
    return { git: defaultGit, checkout, onBranch: () => fixtureGit(checkout, "checkout", "--quiet", "-B", "work"), nowhere: temporaryDirectory("checkout-git-plain-") };
  }],
  ["memory", () => {
    const state = { lacks: [OLDER, NEWER], branch: null as string | null, fetched: true };
    return { git: memoryCheckoutGit({ "/project": state }), checkout: "/project", onBranch: () => { state.branch = "work"; }, nowhere: "/plain" };
  }],
];

for (const [name, world] of worlds) casesFor(name, world);

function casesFor(name: string, world: WorldMaker): void {
  test(`${name}: what HEAD lacks is counted, and its age is the oldest commit's`, async () => {
    const { git, checkout } = world();
    assert.deepEqual(await behindOf(git, checkout, "origin/main"), { commits: 2, since: OLDER * 1000 });
  });

  test(`${name}: the origin ref is the recorded one or origin/HEAD's, and a ref that is not there is null`, async () => {
    const { git, checkout } = world();
    assert.deepEqual([await knownOriginRef(git, checkout, null), await knownOriginRef(git, checkout, "origin/main"), await knownOriginRef(git, checkout, "origin/gone")], ["origin/main", "origin/main", null]);
  });

  test(`${name}: HEAD is detached until it is on a branch`, async () => {
    const { git, checkout, onBranch } = world();
    assert.equal(await isDetached(git, checkout), true);
    onBranch();
    assert.equal(await isDetached(git, checkout), false);
  });

  test(`${name}: a folder that is no checkout has no origin ref and fails the log`, async () => {
    const { git, nowhere } = world();
    assert.equal(await knownOriginRef(git, nowhere, null), null);
    await assert.rejects(behindOf(git, nowhere, "origin/main"));
  });
}
