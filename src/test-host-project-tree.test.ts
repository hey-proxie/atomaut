/**
 * no-token: none -- reads and writes temporary directories and runs `git` in them; nothing here reaches `gh` or `herdr`
 *
 * HEY-76: the clone a test run is given of a checkout named on purpose, and what the run watches of the checkout itself.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { sandboxGitEnv } from "./lib/git-env.ts";
import { tmpDir } from "./lib/tmp-fixture.ts";
import { cloneProjectTree, namedTreeIn, PROJECT_TREE_ENV, ProjectTreeRefusal } from "./test-host-project-tree.ts";
import { layTestHost, watchNamedTree } from "./test-host.ts";

test("the clone holds the named checkout's committed HEAD, detached, and leaves the checkout as it was", () => {
  const checkout = checkoutWithOneCommit();
  const before = stateOf(checkout);
  const clone = cloneProjectTree(checkout, into());
  assertClonedHead(clone, checkout);
  assert.deepEqual(stateOf(checkout), before);
});

test("a shallow source, as CI's checkout gives, is cloned too", () => {
  const origin = checkoutWithOneCommit();
  const shallow = join(tmpDir("named-tree-shallow-"), "shallow");
  git(dirname(shallow), "clone", "-q", "--depth", "1", `file://${origin}`, shallow);
  assert.equal(git(shallow, "rev-parse", "--is-shallow-repository").trim(), "true", "the premise");
  git(shallow, "checkout", "-q", "--detach");
  assert.equal(headOf(cloneProjectTree(shallow, into())), headOf(origin));
});

test("a linked worktree is a checkout", () => {
  const main = checkoutWithOneCommit();
  const worktree = join(tmpDir("named-tree-worktree-"), "worktree");
  git(main, "worktree", "add", "-q", "--detach", worktree);
  assertClonedHead(cloneProjectTree(worktree, into()), worktree);
});

test("a machine whose global hooks fail after a checkout still gets its clone", () => {
  const checkout = checkoutWithOneCommit();
  const home = tmpDir("named-tree-hooks-");
  write(join(home, "hooks", "post-checkout"), "#!/bin/sh\nexit 1\n");
  execFileSync("chmod", ["+x", join(home, "hooks", "post-checkout")]);
  write(join(home, ".gitconfig"), `[core]\n\thooksPath = ${join(home, "hooks")}\n`);
  withEnv({ HOME: home, XDG_CONFIG_HOME: join(home, "none") }, () => {
    assert.equal(execFileSync("git", ["config", "--get", "core.hooksPath"], { cwd: home, env: sandboxGitEnv(), encoding: "utf8" }).trim(), join(home, "hooks"), "the premise");
    assertClonedHead(cloneProjectTree(checkout, into()), checkout);
  });
});

test("what is not the top of a checkout with a commit is refused in one line that names it", () => {
  const plain = tmpDir("named-tree-plain-");
  const inside = join(checkoutWithOneCommit(), "folder");
  mkdirSync(inside);
  const unborn = tmpDir("named-tree-unborn-");
  git(unborn, "init", "-q");
  const gitDir = join(checkoutWithOneCommit(), ".git");
  for (const path of [plain, join(plain, "absent"), inside, unborn, gitDir]) {
    assert.throws(() => cloneProjectTree(path, into()), (error) => error instanceof ProjectTreeRefusal && error.message === refusalOf(path), path);
  }
});

test("the opt-in is read as an absolute path, and unset or empty names none", () => {
  assert.equal(namedTreeIn({}), null);
  assert.equal(namedTreeIn({ [PROJECT_TREE_ENV]: "" }), null);
  assert.equal(namedTreeIn({ [PROJECT_TREE_ENV]: "/a/checkout" }), "/a/checkout");
  assert.equal(namedTreeIn({ [PROJECT_TREE_ENV]: relative(process.cwd(), "/a/checkout") }), "/a/checkout");
});

test("layTestHost's host names a clone of the named checkout, beside the fixture it laid, and removes both", () => {
  const checkout = checkoutWithOneCommit();
  const env: NodeJS.ProcessEnv = { [PROJECT_TREE_ENV]: relative(process.cwd(), checkout) };
  const remove = layTestHost(env);
  const hostFile = env.AGENT_ORG_HOST ?? "";
  const scratch = dirname(dirname(dirname(hostFile)));
  const { primary, projects } = JSON.parse(readFileSync(hostFile, "utf8")) as { primary: string; projects: Array<{ id: string; checkout: string }> };
  assert.deepEqual(projects, [{ id: primary, checkout: join(scratch, "project-tree") }], "only the checkout moved: the host file is still the fixture's");
  assert.equal(primary, "fixture");
  assertClonedHead(join(scratch, "project-tree"), checkout);
  assert.equal(env[PROJECT_TREE_ENV], checkout, "absolute, for a child that starts elsewhere");
  remove();
  assert.equal(existsSync(scratch), false);
});

test("a refused checkout leaves no scratch directory behind and the environment untouched", () => {
  const temp = tmpDir("named-tree-temp-");
  const path = tmpDir("named-tree-refused-");
  const env: NodeJS.ProcessEnv = { [PROJECT_TREE_ENV]: path, AGENT_ORG_HOST: "/live/host.json" };
  withEnv({ TMPDIR: temp }, () => assert.throws(() => layTestHost(env), ProjectTreeRefusal));
  assert.deepEqual(readdirSync(temp), []);
  assert.deepEqual(env, { [PROJECT_TREE_ENV]: path, AGENT_ORG_HOST: "/live/host.json" });
});

test("the named checkout's project.json and host.json are watched, and nothing is when none is named", () => {
  const checkout = checkoutWithOneCommit();
  const declarations = [join(checkout, ".agent-org", "project.json"), join(checkout, ".agent-org", "host.json")];
  const changed = watchNamedTree({ [PROJECT_TREE_ENV]: checkout });
  const unnamed = watchNamedTree({});
  assert.deepEqual(changed(), []);
  for (const path of declarations) write(path, "{}");
  assert.deepEqual(changed(), declarations);
  assert.deepEqual(unnamed(), []);
});

const into = () => join(tmpDir("named-tree-clone-"), "project-tree");
const headOf = (checkout: string) => git(checkout, "rev-parse", "HEAD").trim();
const refusalOf = (path: string) => `${PROJECT_TREE_ENV} names ${path}, which is not a git checkout: unset it to run against the fixture project`;

/** What the source `checkout` holds that a clone must not change: its status, and every path in its `.git`. */
function stateOf(checkout: string) {
  return { status: git(checkout, "status", "--porcelain"), gitDir: readdirSync(join(checkout, ".git"), { recursive: true }).map(String).toSorted() };
}

/** The `clone` holds the commit of `checkout`, detached, with no remote, and none of what was not committed. */
function assertClonedHead(clone: string, checkout: string): void {
  assert.equal(headOf(clone), headOf(checkout));
  assert.equal(git(clone, "rev-parse", "--abbrev-ref", "HEAD").trim(), "HEAD", "detached");
  assert.equal(git(clone, "remote").trim(), "", "nothing leads back to the source");
  assert.equal(readFileSync(join(clone, "committed.txt"), "utf8"), "first");
  assert.equal(existsSync(join(clone, "uncommitted.txt")), false);
}

/** Run `body` with `vars` laid over this process's environment, and put each back as it was. */
function withEnv(vars: Record<string, string>, body: () => void): void {
  const before = Object.keys(vars).map((name) => ({ name, value: process.env[name] }));
  try {
    Object.assign(process.env, vars);
    body();
  } finally {
    before.forEach(putBack);
  }
}

/** Put the variable `name` back to `value`, which is undefined when it was not set. */
function putBack({ name, value }: { name: string; value: string | undefined }): void {
  if (value === undefined) Reflect.deleteProperty(process.env, name);
  else process.env[name] = value;
}

/** A checkout with one committed file and one that is not committed. */
function checkoutWithOneCommit(): string {
  const checkout = join(tmpDir("named-tree-"), "checkout");
  write(join(checkout, "committed.txt"), "first");
  git(checkout, "init", "-q");
  git(checkout, "add", "-A");
  git(checkout, "commit", "-q", "-m", "first");
  write(join(checkout, "uncommitted.txt"), "not yet");
  return checkout;
}

/** Run `git` with `args` in `cwd`, without the machine's signing or hooks, and return what it printed. */
function git(cwd: string, ...args: string[]): string {
  const own = ["user.name=fixture", "user.email=fixture@example.invalid", "commit.gpgsign=false", "core.hooksPath=/dev/null"];
  return execFileSync("git", [...own.flatMap((setting) => ["-c", setting]), ...args], { cwd, env: sandboxGitEnv(), encoding: "utf8", stdio: "pipe" });
}

/** Write `text` at `path`, making its directory, and return the path. */
function write(path: string, text: string): string {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return path;
}
