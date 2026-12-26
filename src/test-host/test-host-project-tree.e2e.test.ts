/**
 * no-token: none -- reads and writes temporary directories and runs `git` in them; nothing here reaches `gh` or `herdr`
 *
 * HEY-76: the clone a test run is given of a checkout named on purpose, made by real git. The decisions are in `test-host-project-tree.test.ts`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { copiedRepository } from "../lib/test-runs/copied-repository-fixture.ts";
import { withEnvironment } from "../lib/stand-ins/environment-fixture.ts";
import { sandboxGitEnvironment } from "../lib/git-environment.ts";
import { fixtureGit } from "../lib/git/git-fixture.ts";
import { temporaryDirectory } from "../lib/temporary-fixture.ts";
import { cloneProjectTree } from "./test-host-project-tree.ts";
import { compareCodeUnits } from "../lib/code-unit-order.ts";

test("the clone holds the named checkout's committed HEAD, detached, and leaves the checkout as it was", () => {
  const checkout = checkoutWithOneCommit();
  const before = stateOf(checkout);
  const clone = cloneProjectTree(checkout, into());
  assertClonedHead(clone, checkout);
  assert.deepEqual(stateOf(checkout), before);
});

test("a shallow source, as CI's checkout gives, is cloned too", () => {
  const origin = checkoutWithOneCommit();
  const shallow = join(temporaryDirectory("named-tree-shallow-"), "shallow");
  fixtureGit(dirname(shallow), "clone", "-q", "--depth", "1", `file://${origin}`, shallow);
  assert.ok(existsSync(join(shallow, ".git", "shallow")), "the premise: git marks the clone as shallow");
  fixtureGit(shallow, "checkout", "-q", "--detach");
  const shallowClone = cloneProjectTree(shallow, into());
  assert.equal(headOf(shallowClone), headOf(origin));
});

test("a linked worktree is a checkout", () => {
  const main = checkoutWithOneCommit();
  const worktree = join(temporaryDirectory("named-tree-worktree-"), "worktree");
  fixtureGit(main, "worktree", "add", "-q", "--detach", worktree);
  assertClonedHead(cloneProjectTree(worktree, into()), worktree);
});

test("a machine whose git settings would fail the clone or act in it still gets its clone", () => {
  const shallow = join(temporaryDirectory("named-tree-settings-source-"), "shallow");
  fixtureGit(dirname(shallow), "clone", "-q", "--depth", "1", `file://${checkoutWithOneCommit()}`, shallow);
  const home = temporaryDirectory("named-tree-settings-");
  write(join(home, "hooks", "post-checkout"), "#!/bin/sh\nexit 1\n");
  execFileSync("chmod", ["+x", join(home, "hooks", "post-checkout")]);
  write(join(home, ".gitconfig"), `[core]\n\thooksPath = ${join(home, "hooks")}\n[clone]\n\tdefaultRemoteName = upstream\n\trejectShallow = true\n`);
  withEnvironment({ HOME: home, XDG_CONFIG_HOME: join(home, "none") }, () => {
    const set = execFileSync("git", ["config", "--get", "clone.defaultRemoteName"], { cwd: home, env: sandboxGitEnvironment(), encoding: "utf8" });
    assert.equal(set.trim(), "upstream", "the premise: git reads this machine's settings");
    assertClonedHead(cloneProjectTree(shallow, into()), shallow);
  });
});

const into = () => join(temporaryDirectory("named-tree-clone-"), "project-tree");
const headOf = (checkout: string) => fixtureGit(checkout, "rev-parse", "HEAD").trim();

/** What the source `checkout` holds that a clone must not change: its status, and every path in its `.git`. */
function stateOf(checkout: string) {
  return { status: fixtureGit(checkout, "status", "--porcelain"), gitDir: readdirSync(join(checkout, ".git"), { recursive: true }).map(String).toSorted(compareCodeUnits) };
}

/** The `clone` holds the commit of `checkout`, detached, with no remote, and none of what was not committed. */
function assertClonedHead(clone: string, checkout: string): void {
  assert.equal(headOf(clone), headOf(checkout));
  assert.equal(fixtureGit(clone, "rev-parse", "--abbrev-ref", "HEAD").trim(), "HEAD", "detached");
  assert.equal(fixtureGit(clone, "remote").trim(), "", "nothing leads back to the source");
  assert.equal(readFileSync(join(clone, "committed.txt"), "utf8"), "first");
  assert.equal(existsSync(join(clone, "uncommitted.txt")), false);
}

/** A checkout with one committed file and one that is not committed. */
const template = copiedRepository("named-tree-", (root) => {
  const checkout = join(root, "checkout");
  write(join(checkout, "committed.txt"), "first");
  fixtureGit(checkout, "init", "-q");
  fixtureGit(checkout, "add", "-A");
  fixtureGit(checkout, "commit", "-q", "-m", "first");
  write(join(checkout, "uncommitted.txt"), "not yet");
  return { checkout };
});
const checkoutWithOneCommit = (): string => template().checkout;

/** Write `text` at `path`, making its directory, and return the path. */
function write(path: string, text: string): string {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return path;
}
