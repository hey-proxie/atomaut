/** HEY-621: a copy has the checkout's history, borrowed, so a test that judges a change against its base runs in it */
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";

import { fixtureGit } from "../../lib/git/git-fixture.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { copiedRepository } from "../../lib/test-runs/copied-repository-fixture.ts";
import { judgePin } from "../../lib/test-runs/pin-ratchet.ts";
import { written } from "../break-check.e2e.test.support.ts";
import { isolationOf } from "../one-run/isolation.ts";
import { bareRepository, restoreAfterEach } from "../own-forms.e2e.test.support.ts";
import { makeCopy } from "./copies.ts";

const mergeBaseIn = (directory: string): string => fixtureGit(directory, "merge-base", "HEAD", "origin/main").trim();
const headOf = (directory: string): string => fixtureGit(directory, "rev-parse", "HEAD").trim();
/** What `judgePin` lists under a tree: the files of `pop` in `tree`. */
const popOf = (tree: string): string[] => readdirSync(join(tree, "pop"));

/** A person's own git settings that would stop a commit: it must be signed by a program that fails, by a name only the configuration may give. */
const STRICT_SETTINGS = "[commit]\n\tgpgsign = true\n[gpg]\n\tprogram = false\n[user]\n\tuseConfigOnly = true\n";
restoreAfterEach("HOME");

/** The directory of git objects that the sandbox of the first job of the checkout at `root`, whose copy is `copy`, is given to read. */
async function sandboxObjectsOf(root: string, copy: string): Promise<string | undefined> {
  const sandbox = await isolationOf({ directory: dirname(copy), root, job: 0, isSandboxed: true, folder: "", linked: { packages: [], paths: [] } });
  return sandbox.find((word, at) => sandbox[at - 1] === "--ro-bind-try" && word.endsWith("objects"));
}

async function copyOf(root: string): Promise<string> {
  const copy = join(temporaryDirectory("copy-repository-"), "copy-0");
  await makeCopy(root, copy);
  return copy;
}

/** A checkout with `origin/main` at its first commit, which holds `pop/held`, a commit on top that adds `pop/added`, and an edit that is not committed. */
const changedCheckout = copiedRepository("copy-repository-checkout-", (root) => {
  fixtureGit(root, "init", "--quiet", "--initial-branch=main");
  written(root, { ".gitignore": "pop/held\n", "pop/held": "held\n" });
  fixtureGit(root, "add", "--all", "--force");
  fixtureGit(root, "commit", "--quiet", "--message=base");
  const base = headOf(root);
  fixtureGit(root, "update-ref", "refs/remotes/origin/main", base);
  written(root, { "pop/added": "added\n" });
  fixtureGit(root, "add", "--all");
  fixtureGit(root, "commit", "--quiet", "--message=on top");
  const head = headOf(root);
  written(root, { "pop/held": "edited\n" });
  return { root, base, head };
});

test("HEY-621: a copy is judged against the checkout's base: the same merge base, a clean tree with the edit, and only what the change added is reported", async () => {
  const { root, base, head } = changedCheckout();
  const home = temporaryDirectory("copy-repository-home-");
  written(home, { ".gitconfig": STRICT_SETTINGS });
  process.env.HOME = home;
  const copy = await copyOf(root);
  assert.equal(await sandboxObjectsOf(root, copy), join(root, ".git/objects"));
  assert.equal(mergeBaseIn(copy), base);
  assert.equal(fixtureGit(copy, "rev-parse", "HEAD^").trim(), head);
  assert.equal(fixtureGit(copy, "status", "--porcelain", "--ignored"), "");
  assert.equal(readFileSync(join(copy, "pop/held"), "utf8"), "edited\n");
  for (const path of [".git/info/exclude", ".git/hooks/pre-commit"]) writeFileSync(join(copy, path), "a test's own\n");
  const { undeclared } = judgePin({ repo: copy, paths: ["pop"], scan: popOf, current: ["added", "held"], declared: [], env: {} });
  assert.deepEqual(undeclared, ["added"]);
});

test("HEY-621: a linked worktree's copy has the same merge base, and its sandbox reads the objects of the main checkout", async () => {
  const { root, base } = changedCheckout();
  const linked = join(temporaryDirectory("copy-repository-"), "linked");
  fixtureGit(root, "worktree", "add", "--quiet", "--detach", linked);
  const copy = await copyOf(linked);
  assert.equal(mergeBaseIn(copy), base);
  assert.equal(await sandboxObjectsOf(linked, copy), join(root, ".git/objects"));
});

test("HEY-621: a shallow checkout's copy is made, and git reads its history and merge base", async () => {
  const { root, head } = changedCheckout();
  const shallow = join(temporaryDirectory("copy-repository-"), "shallow");
  fixtureGit(root, "clone", "--quiet", "--depth=1", `file://${root}`, shallow);
  const copy = await copyOf(shallow);
  assert.equal(mergeBaseIn(copy), head);
  assert.equal(fixtureGit(copy, "rev-list", "--count", "HEAD").trim(), "2");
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

const originIn = (directory: string): string => fixtureGit(directory, "remote", "get-url", "origin").trim();
const pushFromCopy = (copy: string): string => fixtureGit(copy, "push", "--quiet", "origin", "HEAD:refs/heads/pushed");

test("HEY-661: a copy's origin has the checkout's address without its user name and password", async () => {
  const { root } = changedCheckout();
  fixtureGit(root, "remote", "add", "origin", "https://someone:a-token@example.invalid/a/repository.git");
  const copy = await copyOf(root);
  assert.equal(originIn(copy), "https://example.invalid/a/repository.git");
  assert.ok(!readFileSync(join(copy, ".git/config"), "utf8").includes("a-token"));
});

test("HEY-661: a push from a copy fails, and the repository its origin names gains no ref", async () => {
  const { root } = changedCheckout();
  const remote = join(temporaryDirectory("copy-repository-"), 'a "bare" #1\\ repository.git');
  fixtureGit(root, "init", "--quiet", "--bare", remote);
  fixtureGit(root, "remote", "add", "origin", remote);
  const copy = await copyOf(root);
  assert.equal(originIn(copy), remote);
  assert.throws(() => pushFromCopy(copy));
  assert.equal(fixtureGit(remote, "for-each-ref"), "");
});

test("HEY-661: a checkout with no origin gives a copy with none", async () => {
  const copy = await copyOf(bareRepository({ value: "1\n" }));
  assert.equal(fixtureGit(copy, "remote"), "");
});
