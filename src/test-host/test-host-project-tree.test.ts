/**
 * no-token: none -- reads and writes temporary directories; `git` is the stand-in, held to git by `tree-git.e2e.test.ts`
 *
 * HEY-76: the clone a test run is given of a checkout named on purpose, and what the run watches of the checkout itself. The clone git makes is in
 * `test-host-project-tree.e2e.test.ts`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { withEnv } from "../lib/env-fixture.ts";
import { tmpDir } from "../lib/tmp-fixture.ts";
import { cloneProjectTree, namedTreeIn, PROJECT_TREE_ENV, ProjectTreeRefusal } from "./test-host-project-tree.ts";
import { layTestHost, watchNamedTree } from "./test-host.ts";
import { memoryTreeGit, type Checkout } from "./tree-git-memory.test.support.ts";

const HEAD = "a".repeat(40);

test("a committed symlink that leads out of the clone is refused: a write through it would pass the clone by", () => {
  assertLinkRefused((checkout) => join(checkout, "committed.txt"));
  assertLinkRefused(() => "../outside");
  assertLinkRefused(() => "folder/../../outside");
});

test("a committed symlink that stays in the tree is served, whether or not its target is there", () => {
  const { checkout, git } = checkoutWith({ "folder/to-committed": "../committed.txt", "to-nothing": "folder/absent" });
  const clone = cloneProjectTree(checkout, into(), git);
  assert.equal(readFileSync(join(clone, "folder", "to-committed"), "utf8"), "first");
});

test("what is not the top of a checkout with a commit is refused in one line that names it", () => {
  const plain = tmpDir("named-tree-plain-");
  const { checkout } = checkoutWith({});
  const inside = join(checkout, "folder");
  mkdirSync(inside);
  const unborn = tmpDir("named-tree-unborn-");
  const gitDir = join(checkout, ".git");
  mkdirSync(gitDir);
  const git = memoryTreeGit({ [checkout]: oneCommit(), [unborn]: { head: null } });
  for (const path of [plain, join(plain, "absent"), inside, unborn, gitDir]) {
    assert.throws(() => cloneProjectTree(path, into(), git), (error) => error instanceof ProjectTreeRefusal && error.message === refusalOf(path), path);
  }
});

test("the opt-in is read as an absolute path, and unset or empty names none", () => {
  assert.equal(namedTreeIn({}), null);
  assert.equal(namedTreeIn({ [PROJECT_TREE_ENV]: "" }), null);
  assert.equal(namedTreeIn({ [PROJECT_TREE_ENV]: "/a/checkout" }), "/a/checkout");
  assert.equal(namedTreeIn({ [PROJECT_TREE_ENV]: relative(process.cwd(), "/a/checkout") }), "/a/checkout");
});

test("a refused checkout leaves no scratch directory behind and the environment untouched", () => {
  const temp = tmpDir("named-tree-temp-");
  const path = tmpDir("named-tree-refused-");
  const env: NodeJS.ProcessEnv = { [PROJECT_TREE_ENV]: path, ATOMAUT_HOST: "/live/host.json" };
  withEnv({ TMPDIR: temp }, () => assert.throws(() => layTestHost(env, memoryTreeGit()), ProjectTreeRefusal));
  assert.deepEqual(readdirSync(temp), []);
  assert.deepEqual(env, { [PROJECT_TREE_ENV]: path, ATOMAUT_HOST: "/live/host.json" });
});

test("the named checkout's project.json and host.json are watched, and nothing is when none is named", () => {
  const checkout = tmpDir("named-tree-watched-");
  const declarations = [join(checkout, ".agent-org", "project.json"), join(checkout, ".agent-org", "host.json")];
  const changed = watchNamedTree({ [PROJECT_TREE_ENV]: checkout });
  const unnamed = watchNamedTree({});
  assert.deepEqual(changed(), []);
  for (const path of declarations) write(path, "{}");
  assert.deepEqual(changed(), declarations);
  assert.deepEqual(unnamed(), []);
});

test("a laid host's project is the clone of the named checkout, and its home names the laid host file", () => {
  const { checkout, git } = checkoutWith({});
  const env: NodeJS.ProcessEnv = { [PROJECT_TREE_ENV]: checkout };
  const remove = layTestHost(env, git);
  const hostFile = env.ATOMAUT_HOST ?? "";
  const scratch = dirname(dirname(dirname(hostFile)));
  const { projects } = JSON.parse(readFileSync(hostFile, "utf8")) as { projects: Array<{ checkout: string }> };
  assert.equal(projects[0]!.checkout, join(scratch, "project-tree"));
  assert.equal(env[PROJECT_TREE_ENV], join(scratch, "project-tree"));
  assert.equal(readFileSync(join(env.ATOMAUT_HOME ?? "", "host-file"), "utf8"), `${hostFile}\n`);
  remove();
  assert.equal(existsSync(scratch), false);
});

test("the clone is shared, detached at the checkout's commit and left with no remote, and the fixture's commit signs nothing and maintains nothing", () => {
  const { checkout, git } = checkoutWith({});
  const calls: string[] = [];
  const env: NodeJS.ProcessEnv = { [PROJECT_TREE_ENV]: checkout };
  layTestHost(env, (cwd, args) => {
    calls.push(args.join(" "));
    return git(cwd, args);
  })();
  for (const call of [`clone --quiet --shared --no-checkout ${checkout} ${env[PROJECT_TREE_ENV]}`, `checkout --quiet --detach ${HEAD}`, "remote remove origin", "config maintenance.auto false", "config gc.auto 0"]) {
    assert.ok(calls.includes(call), `${call}\n${calls.join("\n")}`);
  }
  assert.ok(calls.some((call) => call.includes("-c commit.gpgsign=false -c core.hooksPath=/dev/null commit ")), calls.join("\n"));
});

const into = () => join(tmpDir("named-tree-clone-"), "project-tree");
const refusalOf = (path: string) => `${PROJECT_TREE_ENV} names ${path}, which is not a git checkout: unset it to run against the fixture project`;
const oneCommit = (links: Record<string, string> = {}): Checkout => ({ head: HEAD, files: { "committed.txt": "first" }, links });

/** A checkout folder with one committed file and the committed `links`, and the git that knows it. */
function checkoutWith(links: Record<string, string>) {
  const checkout = join(tmpDir("named-tree-"), "checkout");
  write(join(checkout, "committed.txt"), "first");
  return { checkout, git: memoryTreeGit({ [checkout]: oneCommit(links) }) };
}

/** A checkout with a committed symlink to what `targetIn` names for it is refused, in the line that names the link. */
function assertLinkRefused(targetIn: (checkout: string) => string): void {
  const checkout = join(tmpDir("named-tree-"), "checkout");
  write(join(checkout, "committed.txt"), "first");
  const git = memoryTreeGit({ [checkout]: oneCommit({ link: targetIn(checkout) }) });
  const why = `${PROJECT_TREE_ENV} names ${checkout}, whose committed symlink \`link\` leads out of the clone: unset it to run against the fixture project`;
  assert.throws(() => cloneProjectTree(checkout, into(), git), (error) => error instanceof ProjectTreeRefusal && error.message === why, targetIn(checkout));
}

/** Write `text` at `path`, making its directory, and return the path. */
function write(path: string, text: string): string {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
  return path;
}
