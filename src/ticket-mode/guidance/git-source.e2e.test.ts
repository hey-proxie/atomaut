import assert from "node:assert/strict";
import { mkdirSync, rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { fixtureGit } from "../../lib/git/git-fixture.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { guidanceSourceOf } from "./git-source.ts";
import { checkoutWith, GUIDED, guidedCheckout, plainCheckout } from "./guidance-checkout.test.support.ts";

test("HEY-638: guidance is read from origin's default branch, not from a pull request's commit or the files of the checkout", async () => {
  const source = await guidanceSourceOf(guidedCheckout(), assert.fail);
  assert.ok(source);
  assert.equal(source.ref, "origin/trunk");
  assert.deepEqual(source.files, [{ path: ".atomaut/design-principles.md", bytes: 14 }]);
  assert.equal(await source.read(".atomaut/design-principles.md"), "Keep it plain.");
  assert.equal(await source.exists("src/ui"), true);
  assert.equal(await source.exists("src/api"), false);
});

test("HEY-638: a folder that is no checkout, a checkout with no origin and one with no .atomaut have no guidance", async () => {
  const bare = temporaryDirectory("guidance-none-");
  assert.equal(await guidanceSourceOf(bare, assert.fail), null);
  fixtureGit(bare, "init", "-q");
  assert.equal(await guidanceSourceOf(bare, assert.fail), null);
  assert.equal(await guidanceSourceOf(plainCheckout(), assert.fail), null);
});

test("HEY-638: a symbolic link is not read as its target's path", async () => {
  const root = checkoutWith({});
  mkdirSync(join(root, ".atomaut"), { recursive: true });
  symlinkSync("../readme.md", join(root, ".atomaut/design-principles.md"));
  publish(root);
  const source = await guidanceSourceOf(root, assert.fail);
  await assert.rejects(async () => source?.read(".atomaut/design-principles.md"), /symbolic link/);
});

test("HEY-638: a branch git cannot list is said on the log, not taken for a repository with no guidance", async () => {
  const root = checkoutWith(GUIDED);
  const tree = fixtureGit(root, "rev-parse", "refs/remotes/origin/trunk^{tree}").trim();
  rmSync(join(root, ".git/objects", tree.slice(0, 2), tree.slice(2)), { force: true });
  const lines: string[] = [];
  assert.equal(await guidanceSourceOf(root, (line) => { lines.push(line); }), null);
  assert.ok(lines.length === 1 && lines[0].includes("is left out of the brief"), lines.join("\n"));
});

test("HEY-638: a file over a million bytes is not read", async () => {
  const source = await guidanceSourceOf(checkoutWith({ ".atomaut/empirical-research.md": "x".repeat(1_000_001) }), assert.fail);
  await assert.rejects(async () => source?.read(".atomaut/empirical-research.md"), /over 1000000 bytes/);
});

/** Commits the link under `.atomaut/` of the checkout at `root` and makes it what `origin` holds. */
function publish(root: string): void {
  fixtureGit(root, "add", ".atomaut/design-principles.md");
  fixtureGit(root, "commit", "-q", "-m", "link");
  fixtureGit(root, "update-ref", "refs/remotes/origin/trunk", "HEAD");
}
