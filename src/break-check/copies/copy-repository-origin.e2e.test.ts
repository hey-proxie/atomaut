/** HEY-661: a copy names its checkout's origin, so a test that asks for the repository is answered, with no credentials and no way to push */
import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { fixtureGit } from "../../lib/git/git-fixture.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { copiedRepository } from "../../lib/test-runs/copied-repository-fixture.ts";
import { written } from "../break-check.e2e.test.support.ts";
import { bareRepository } from "../own-forms.e2e.test.support.ts";
import { makeCopy } from "./copies.ts";

const checkout = copiedRepository("copy-origin-checkout-", (root) => {
  written(root, { value: "1\n" });
  fixtureGit(root, "init", "--quiet", "--initial-branch=main");
  fixtureGit(root, "add", "--all");
  fixtureGit(root, "commit", "--quiet", "--message=base");
  return { root };
});

async function copyOf(root: string): Promise<string> {
  const copy = join(temporaryDirectory("copy-origin-"), "copy-0");
  await makeCopy(root, copy);
  return copy;
}

const originIn = (directory: string): string => fixtureGit(directory, "remote", "get-url", "origin").trim();
const pushFromCopy = (copy: string): string => fixtureGit(copy, "push", "--quiet", "origin", "HEAD:refs/heads/pushed");

test("HEY-661: a copy's origin has the checkout's address without its user name and password", async () => {
  const { root } = checkout();
  fixtureGit(root, "remote", "add", "origin", "https://someone:a-token@example.invalid/a/repository.git");
  const copy = await copyOf(root);
  assert.equal(originIn(copy), "https://example.invalid/a/repository.git");
  assert.ok(!readFileSync(join(copy, ".git/config"), "utf8").includes("a-token"));
});

test("HEY-661: a push from a copy fails, and the repository its origin names gains no ref", async () => {
  const { root } = checkout();
  const remote = join(temporaryDirectory("copy-origin-"), String.raw`a "bare" #1\ repository.git`);
  fixtureGit(root, "init", "--quiet", "--bare", remote);
  fixtureGit(root, "remote", "add", "origin", remote);
  const copy = await copyOf(root);
  assert.equal(originIn(copy), remote);
  assert.throws(() => pushFromCopy(copy));
  assert.equal(fixtureGit(remote, "for-each-ref"), "");
});

test("HEY-661: a checkout with no origin gives a copy with none", async () => {
  const copy = await copyOf(checkout().root);
  assert.equal(fixtureGit(copy, "remote"), "");
});

test("HEY-621: a checkout with no origin/main, and one with no commit, each still get a copy, without that ref or that parent", async () => {
  const unpushed = await copyOf(bareRepository({ value: "1\n" }));
  assert.equal(existsSync(join(unpushed, ".git/refs/remotes")), false);
  assert.equal(fixtureGit(unpushed, "rev-list", "--count", "HEAD").trim(), "2");
  const unborn = temporaryDirectory("copy-repository-");
  fixtureGit(unborn, "init", "--quiet", "--object-format=sha256");
  writeFileSync(join(unborn, "value"), "1\n");
  const copy = await copyOf(unborn);
  assert.equal(fixtureGit(copy, "rev-list", "--count", "HEAD").trim(), "1");
  assert.equal(fixtureGit(copy, "rev-parse", "--show-object-format").trim(), "sha256");
});
