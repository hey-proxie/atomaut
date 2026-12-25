// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- git runs only in repositories this file builds in a temporary directory; nothing reaches the network, `gh` or the real home
/**
 * THE CONTRACT of the comparison's stand-in git, one list of cases run against `copyGitCli` over real repositories and against `memoryCopyGit`, and a few comparisons of real checkouts end to end.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { copiedRepository } from "../../lib/copied-repository-fixture.ts";
import { fixtureGit } from "../../lib/git-fixture.ts";
import { copyGitCli, type CopyGit } from "./tool-copy-git.ts";
import { buildHistory, installAt, memoryHistory } from "./tool-copy-history.test.support.ts";
import { compareWithInstalled, copyVersion } from "./tool-copy.ts";

/** The history with its install, a checkout at each of `old` and `ahead`, one at the tag, a folder that is no checkout, and a checkout of another history. */
type World = { tool: string; git: CopyGit; old: string; source: string; ahead: string; behind: string; front: string; tagged: string; plain: string; stranger: string };

const real = copiedRepository("tool-copy-contract-", (root) => {
  const { tool } = installAt(join(root, "tool"), "v0.304.1");
  const work = join(root, "work");
  mkdirSync(work);
  const git = (...args: string[]) => fixtureGit(work, ...args).trim();
  git("init", "--quiet", "--initial-branch=main");
  const built = buildHistory(work, {
    commit: (message) => (git("add", "-A"), git("commit", "--quiet", "-m", message), git("rev-parse", "HEAD")),
    branch: (name) => void git("checkout", "--quiet", "-b", name),
    tag: (name) => void git("tag", name),
    checkout: (name) => void git("checkout", "--quiet", name),
  });
  fixtureGit(tool, "clone", "--quiet", "--bare", work, "repo.git");
  const checkout = (name: string, at: string): string => {
    const path = join(root, name);
    fixtureGit(root, "clone", "--quiet", work, path);
    fixtureGit(path, "checkout", "--quiet", "--detach", at);
    return path;
  };
  return { tool, ...built, behind: checkout("behind", built.old), front: checkout("front", built.ahead), tagged: checkout("tagged", "v0.304.1"), ...unrelated(root) };
});

/** Under `root`, a folder that is no checkout, and a checkout of another history. */
function unrelated(root: string): { plain: string; stranger: string } {
  const [plain, stranger] = [join(root, "plain"), join(root, "stranger")];
  mkdirSync(plain);
  mkdirSync(stranger);
  fixtureGit(stranger, "init", "--quiet", "--initial-branch=main");
  writeFileSync(join(stranger, "a"), "x");
  fixtureGit(stranger, "add", "-A");
  fixtureGit(stranger, "commit", "--quiet", "-m", "elsewhere");
  return { plain, stranger };
}

function memory(): World {
  const { tool, old, source, ahead, checkout, seams } = memoryHistory();
  const [behind, front, tagged] = [checkout("behind", old), checkout("front", ahead), checkout("tagged", "v0.304.1")];
  return { tool, git: seams.git, old, source, ahead, behind, front, tagged, plain: join(tool, "..", "plain"), stranger: join(tool, "..", "stranger") };
}

const worlds: [string, () => World][] = [["git", () => ({ ...real(), git: copyGitCli })], ["memory", memory]];

for (const [name, world] of worlds) contractCases(name, world);

function contractCases(name: string, world: () => World): void {
  test(`${name}: a checkout is named by its exact tag, or by none, and by its short sha`, () => {
    const { git, tagged, front, ahead, plain } = world();
    assert.deepEqual([git.exactTag(tagged), git.exactTag(front), git.exactTag(plain)], ["v0.304.1", null, null]);
    assert.deepEqual([git.shortHead(front), git.shortHead(plain)], [ahead.slice(0, 7), null]);
  });
  test(`${name}: a revision names a commit in the mirror, its first parent among them, or none`, () => {
    const { git, tool, source, front, ahead } = world();
    const mirror = join(tool, "repo.git");
    assert.equal(git.commitOf(mirror, "v0.304.1^{commit}^1"), source);
    assert.notEqual(git.commitOf(mirror, "v0.304.1^{commit}"), source);
    assert.equal(git.commitOf(mirror, "v9.9.9^{commit}"), null);
    assert.equal(git.commitOf(front, "HEAD"), ahead);
  });
  test(`${name}: a commit is before another, is not, or cannot be told where one is not held`, () => assertAncestry(world()));
}

function assertAncestry({ git, front, old, source, ahead, stranger, plain }: World): void {
  const asked = [[front, source, ahead], [front, source, source], [front, ahead, old], [front, source.slice(0, 7), ahead.slice(0, 7)], [stranger, source, "HEAD"], [plain, source, ahead]];
  const answers = asked.map(([repo, ancestor, commit]) => git.ancestry(repo, { ancestor, commit: commit === "HEAD" ? git.commitOf(repo, "HEAD")! : commit }));
  assert.deepEqual(answers, ["ancestor", "ancestor", "not-ancestor", "ancestor", "unknown", "unknown"]);
}

test("end to end: real checkouts are ordered against the installed release, newer, older or unknown", () => {
  const { tool, front, behind, stranger } = real();
  assert.equal(compareWithInstalled(front, { tool }).kind, "newer-or-same");
  assert.equal(compareWithInstalled(behind, { tool }).kind, "older");
  assert.equal(compareWithInstalled(stranger, { tool }).kind, "unknown");
  assert.match(copyVersion(front), /^main@[0-9a-f]{7}$/);
});
