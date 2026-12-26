// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- git is answered from memory (`tool-copy-git-memory.test.support.ts`); files are made in temporary directories, and no program is started
/**
 * WHICH COPY OF THE TOOL A PATH IS, AND WHETHER IT IS AT LEAST AS NEW AS THE INSTALLED ONE (A11-285).
 *
 * The installed tool is `<tool>/current`. Two release folders are ordered by their tags; anything else by git ancestry against the installed release's source commit (the first parent of its
 * tag commit in the mirror), because a checkout of `main` says `0.2.0` in its package.json and a version number cannot place it against a release.
 *
 * What git answers is held to git in `tool-copy-git.e2e.test.ts`, which also compares real checkouts end to end.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { MemoryRepository } from "../../lib/git/memory-repository.test.support.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { installAt, memoryHistory } from "./tool-copy-history.test.support.ts";
import { compareWithInstalled, copyVersion, realCopySeams } from "./tool-copy.ts";
import type { CopyComparison, CopySeams } from "./index.types.ts";

/** Git is never asked: a case that reaches it fails by throwing. */
const refuse = (): never => { throw new Error("git must not be asked for two release folders"); };
const NO_GIT: CopySeams = { realpath: realCopySeams.realpath, git: { exactTag: refuse, shortHead: refuse, commitOf: refuse, ancestry: refuse }, packageVersion: () => null };

const install = () => installAt(join(temporaryDirectory("tool-copy-"), "tool"), "v0.304.1");

/** The name of a main-channel folder, from the first digits of the commit `sha` names. */
const mainName = (sha: string): string => `main-${sha.slice(0, 7)}`;

test("a copy that is the folder current names is the installed tool, and that needs no git", () => {
  const { tool, folder } = install();
  assert.deepEqual(compareWithInstalled(folder("v0.304.1"), { tool }, NO_GIT), { kind: "installed" });
  assert.deepEqual(compareWithInstalled(join(tool, "current"), { tool }, NO_GIT), { kind: "installed" }, "the link itself is the installed tool");
});

test("an install with no current link has nothing to compare with", () => {
  const tool = join(temporaryDirectory("tool-copy-"), "tool");
  assert.deepEqual(compareWithInstalled("/anywhere", { tool }, NO_GIT), { kind: "no-install" });
});

test("two release folders are ordered by their tags: v0.276.0 is older than v0.304.1, v0.310.0 is not", () => {
  const { tool, folder } = install();
  assert.deepEqual(compareWithInstalled(folder("v0.276.0"), { tool }, NO_GIT), { kind: "older", copy: "v0.276.0", installed: "v0.304.1" });
  assert.deepEqual(compareWithInstalled(folder("v0.310.0"), { tool }, NO_GIT), { kind: "newer-or-same", copy: "v0.310.0", installed: "v0.304.1" });
});

/**
 * The comparison for a clone of the history, detached at its `ahead`, `source` or `old` commit.
 * @param at which commit of the history the clone is detached at
 */
function compareClone(at: "ahead" | "source" | "old"): CopyComparison {
  const world = memoryHistory();
  return compareWithInstalled(world.checkout(`clone-${at}`, world[at]), { tool: world.tool }, world.seams);
}

test("a checkout ahead of the installed release's source commit is newer-or-same, though its package.json says 0.2.0", () => {
  const result = compareClone("ahead");
  assert.equal(result.kind, "newer-or-same");
  assert.match((result as Record<"copy", string>).copy, /^main@[0-9a-f]{7}$/);
  assert.equal((result as Record<"installed", string>).installed, "v0.304.1");
});

test("a checkout at the source commit itself is newer-or-same: the release is built on top of it", () => {
  assert.equal(compareClone("source").kind, "newer-or-same");
});

test("a checkout behind the installed release's source commit is older", () => {
  const result = compareClone("old");
  assert.equal(result.kind, "older");
  assert.equal((result as Record<"installed", string>).installed, "v0.304.1");
});

test("a checkout that lacks the commit is unknown, and the fix is the fetch that settles it", () => {
  const { tool, repositories, seams } = memoryHistory();
  const stranger = join(tool, "..", "stranger");
  mkdirSync(stranger);
  writeFileSync(join(stranger, "a"), "x");
  const elsewhere = new MemoryRepository(stranger);
  elsewhere.commit("elsewhere");
  repositories.at.set(stranger, elsewhere);
  const result = compareWithInstalled(stranger, { tool }, seams);
  assert.equal(result.kind, "unknown");
  assert.equal((result as Record<"fix", string>).fix, `git -C ${stranger} fetch origin --tags`);
});

test("a folder that is no git checkout is unknown, and the fix names the installed tool", () => {
  const { tool, seams } = memoryHistory();
  const plain = join(tool, "..", "plain");
  mkdirSync(join(plain, "src"), { recursive: true });
  const result = compareWithInstalled(plain, { tool }, seams);
  assert.equal(result.kind, "unknown");
  assert.match((result as Record<"fix", string>).fix, /\/current\/src\/bin\.ts$/);
});

test("a copy displays as its folder, else its exact tag, else main@sha, else its package's version", () => {
  const { tool, folder, ahead, checkout, seams } = memoryHistory();
  assert.equal(copyVersion(folder("v0.276.0"), seams), "v0.276.0");
  assert.match(copyVersion(checkout("display", ahead), seams), /^main@[0-9a-f]{7}$/);
  const none: CopySeams = { realpath: () => null, git: { ...NO_GIT.git, exactTag: () => null, shortHead: () => null }, packageVersion: () => "v0.9.0" };
  assert.equal(copyVersion(join(tool, "..", "no-such"), none), "v0.9.0");
});

test("on the main channel, version folders named main-<sha> are ordered by the sha they name", () => {
  const { tool, folder, old, source, ahead, seams } = memoryHistory();
  const mainFolder = (sha: string): string => folder(mainName(sha));
  for (const sha of [old, source, ahead]) mkdirSync(join(mainFolder(sha), "src"), { recursive: true });
  rmSync(join(tool, "current"));
  symlinkSync(`versions/${mainName(source)}`, join(tool, "current"));
  assert.deepEqual(compareWithInstalled(mainFolder(ahead), { tool }, seams), { kind: "newer-or-same", copy: mainName(ahead), installed: mainName(source) });
  assert.equal(compareWithInstalled(mainFolder(old), { tool }, seams).kind, "older");
  assert.equal(compareWithInstalled(folder("v0.304.1"), { tool }, seams).kind, "newer-or-same", "a release cut on top of the installed commit is newer");
});

test("a checkout at a release's tag displays as the tag, and a tag that is not the one checked out does not name it", () => {
  const { checkout, ahead, seams } = memoryHistory();
  assert.equal(copyVersion(checkout("tagged", "v0.304.1"), seams), "v0.304.1");
  assert.match(copyVersion(checkout("untagged", ahead), seams), /^main@/);
});

test("a release folder of the same version as the installed one, somewhere else, is newer-or-same and not older", () => {
  const { tool } = install();
  const elsewhere = install().folder("v0.304.1");
  assert.deepEqual(compareWithInstalled(elsewhere, { tool }, NO_GIT), { kind: "newer-or-same", copy: "v0.304.1", installed: "v0.304.1" });
});
