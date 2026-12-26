// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: gh -- throwaway git repositories in temporary directories; nothing real is touched
/**
 * THE CONTRACT of the crash recovery's stand-in git: what `git-repair.ts` asks, run against real git and against `memoryRepairGit`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { copiedRepository } from "../lib/test-runs/copied-repository-fixture.ts";
import { sandboxGitEnvironment } from "../lib/git-environment.ts";
import { fixtureGit } from "../lib/git/git-fixture.ts";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { restoreTruncated } from "./git-repair.ts";
import type { Git } from "./git-repair.types.ts";
import type { CheckoutWorld, CheckoutWorldMaker } from "./repair-git.types.ts";
import { layCheckout, memoryRepairGit } from "./repair-git-memory.test.support.ts";

const compareCodeUnits = (a: string, b: string): number => (a < b ? -1 : (a > b ? 1 : 0));

const FILES = { "project.json": "{}\n", "empty-by-design.txt": "" };

const real: Git = (cwd, commandArguments) => {
  try {
    return { ok: true, out: execFileSync("git", commandArguments, { cwd, encoding: "utf8", env: sandboxGitEnvironment(), stdio: ["ignore", "pipe", "pipe"] }) };
  } catch (error) {
    return { ok: false, out: String(error) };
  }
};

const clones = copiedRepository("repair-git-contract-", (root) => {
  const [origin, clone] = [join(root, "origin"), join(root, "clone")];
  fixtureGit(root, "init", "-q", "-b", "main", origin);
  for (const [path, text] of Object.entries(FILES)) writeFileSync(join(origin, path), text);
  fixtureGit(origin, "add", "-A");
  fixtureGit(origin, "commit", "-q", "-m", "init");
  fixtureGit(root, "clone", "-q", origin, clone);
  return { clone };
});

const worlds: [string, CheckoutWorldMaker][] = [
  ["git", () => ({ git: real, clone: clones().clone })],
  ["memory", () => {
    const clone = temporaryDirectory("repair-git-memory-");
    layCheckout(clone, FILES);
    return { git: memoryRepairGit({ [clone]: FILES }).git, clone };
  }],
];

for (const [name, world] of worlds) casesFor(name, world);

function casesFor(name: string, world: CheckoutWorldMaker): void {
  test(`${name}: the tracked files are listed, each with its size at HEAD, and a path HEAD lacks has none`, () => assertListing(world()));

  test(`${name}: checkout HEAD -- writes a truncated file back`, () => {
    const { git, clone } = world();
    writeFileSync(join(clone, "project.json"), "");
    assert.deepEqual(restoreTruncated(clone, git), ["project.json"]);
    assert.equal(readFileSync(join(clone, "project.json"), "utf8"), FILES["project.json"]);
  });

  test(`${name}: a sound clone fetches and passes fsck, and a folder that is no checkout does not list`, () => {
    const { git, clone } = world();
    assert.deepEqual([git(clone, ["fetch", "--quiet", "--refetch", "--tags", "--force", "origin"]).ok, git(clone, ["fsck", "--connectivity-only", "--no-progress"]).ok], [true, true]);
    assert.equal(git(temporaryDirectory("repair-git-plain-"), ["ls-files", "-z"]).ok, false);
  });
}

function assertListing({ git, clone }: CheckoutWorld): void {
  assert.deepEqual(git(clone, ["ls-files", "-z"]).out.split("\0").filter(Boolean).toSorted(compareCodeUnits), Object.keys(FILES).toSorted(compareCodeUnits));
  assert.equal(git(clone, ["cat-file", "-s", "HEAD:project.json"]).out.trim(), "3");
  assert.equal(git(clone, ["cat-file", "-s", "HEAD:absent"]).ok, false);
}
