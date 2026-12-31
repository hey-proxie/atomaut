/**
 * HEY-76: the clone a test run is given of a checkout named on purpose, and what the run watches of the checkout itself. The clone git makes is in
 * `test-host-project-tree.e2e.test.ts`.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { test } from "node:test";

import { withEnvironment } from "../../lib/stand-ins/environment-fixture.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { memoryTreeGit } from "../stand-ins/tree-git-memory.test.support.ts";
import type { Checkout } from "../stand-ins/tree-git-memory.test.support.types.ts";
import { layTestHost } from "../test-host.ts";
import type { LaidHost } from "../test-host.types.ts";
import { cloneProjectTree, namedTreeIn, PROJECT_TREE_ENV, ProjectTreeRefusalError } from "./test-host-project-tree.ts";
import type { CheckoutTarget } from "./test-host-project-tree.types.ts";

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
  const plain = temporaryDirectory("named-tree-plain-");
  const { checkout } = checkoutWith({});
  const inside = join(checkout, "folder");
  mkdirSync(inside);
  const unborn = temporaryDirectory("named-tree-unborn-");
  const gitDirectory = join(checkout, ".git");
  mkdirSync(gitDirectory);
  const git = memoryTreeGit({ [checkout]: oneCommit(), [unborn]: { head: null } });
  for (const path of [plain, join(plain, "absent"), inside, unborn, gitDirectory]) {
    assert.throws(() => cloneProjectTree(path, into(), git), (error) => error instanceof ProjectTreeRefusalError && error.message === refusalOf(path), path);
  }
});

test("the opt-in is read as an absolute path, and unset or empty names none", () => {
  assert.equal(namedTreeIn({}), null);
  assert.equal(namedTreeIn({ [PROJECT_TREE_ENV]: "" }), null);
  assert.equal(namedTreeIn({ [PROJECT_TREE_ENV]: "/a/checkout" }), "/a/checkout");
  const named: NodeJS.ProcessEnv = { [PROJECT_TREE_ENV]: relative(process.cwd(), "/a/checkout") };
  assert.equal(namedTreeIn(named), "/a/checkout");
});

test("a refused checkout leaves no scratch directory behind and the environment untouched", () => {
  const temporary = temporaryDirectory("named-tree-temp-");
  const path = temporaryDirectory("named-tree-refused-");
  const environment: NodeJS.ProcessEnv = { [PROJECT_TREE_ENV]: path, ATOMAUT_HOST: "/live/host.json" };
  withEnvironment({ TMPDIR: temporary }, () => assert.throws(() => layTestHost(environment, memoryTreeGit()), ProjectTreeRefusalError));
  assert.deepEqual(readdirSync(temporary), []);
  assert.deepEqual(environment, { [PROJECT_TREE_ENV]: path, ATOMAUT_HOST: "/live/host.json" });
});

test("a laid host's project is the clone of the named checkout, and its home names the laid host file", () => {
  const { checkout, git } = checkoutWith({});
  const environment: NodeJS.ProcessEnv = { [PROJECT_TREE_ENV]: checkout };
  const remove = layTestHost(environment, git);
  const hostFile = environment.ATOMAUT_HOST ?? "";
  const scratch = dirname(dirname(dirname(hostFile)));
  const { projects } = JSON.parse(readFileSync(hostFile, "utf8")) as Pick<LaidHost, "projects">;
  assert.equal(projects[0].checkout, join(scratch, "project-tree"));
  assert.equal(environment[PROJECT_TREE_ENV], join(scratch, "project-tree"));
  assert.equal(readFileSync(join(environment.ATOMAUT_HOME ?? "", "host-file"), "utf8"), `${hostFile}\n`);
  remove();
  assert.equal(existsSync(scratch), false);
});

test("the clone is shared, detached at the checkout's commit and left with no remote, and the fixture's commit signs nothing and maintains nothing", () => {
  const { checkout, git } = checkoutWith({});
  const calls: string[] = [];
  const environment: NodeJS.ProcessEnv = { [PROJECT_TREE_ENV]: checkout };
  layTestHost(environment, (cwd, commandArguments) => {
    calls.push(commandArguments.join(" "));
    return git(cwd, commandArguments);
  })();
  for (const call of [`clone --quiet --shared --no-checkout ${checkout} ${environment[PROJECT_TREE_ENV]}`, `checkout --quiet --detach ${HEAD}`, "remote remove origin", "config maintenance.auto false", "config gc.auto 0"]) {
    assert.ok(calls.includes(call), `${call}\n${calls.join("\n")}`);
  }
  assert.ok(calls.some((call) => call.includes("-c commit.gpgsign=false -c core.hooksPath=/dev/null commit ")), calls.join("\n"));
});

const into = () => join(temporaryDirectory("named-tree-clone-"), "project-tree");
const refusalOf = (path: string) => `${PROJECT_TREE_ENV} names ${path}, which is not a git checkout: unset it to run against the fixture project`;
const oneCommit = (links: Record<string, string> = {}): Checkout => ({ head: HEAD, files: { "committed.txt": "first" }, links });

/** A checkout folder with one committed file and the committed `links`, and the git that knows it. */
function checkoutWith(links: Record<string, string>) {
  const checkout = join(temporaryDirectory("named-tree-"), "checkout");
  writeCommitted(checkout);
  return { checkout, git: memoryTreeGit({ [checkout]: oneCommit(links) }) };
}

/** A checkout with a committed symlink to what `targetIn` names for it is refused, in the line that names the link. */
function assertLinkRefused(targetIn: CheckoutTarget): void {
  const checkout = join(temporaryDirectory("named-tree-"), "checkout");
  writeCommitted(checkout);
  const git = memoryTreeGit({ [checkout]: oneCommit({ link: targetIn(checkout) }) });
  const why = `${PROJECT_TREE_ENV} names ${checkout}, whose committed symlink \`link\` leads out of the clone: unset it to run against the fixture project`;
  assert.throws(() => cloneProjectTree(checkout, into(), git), (error) => error instanceof ProjectTreeRefusalError && error.message === why, targetIn(checkout));
}

/** Write the one file `checkout` has committed. */
function writeCommitted(checkout: string): void {
  mkdirSync(checkout, { recursive: true });
  writeFileSync(join(checkout, "committed.txt"), "first");
}
