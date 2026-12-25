// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- the links are made on temporary directories; nothing is spawned
/**
 * #2498 and #3201: a review tree's dependencies, linked from the tick's checkout and from the tree's own packages under the names
 * they declare.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, readFileSync, writeFileSync, existsSync, mkdirSync, symlinkSync, readdirSync, lstatSync, readlinkSync, rmSync as removeSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deliver } from "../wake/fyi-queue.ts";
import { linkReviewDependencies } from "../wake/reviewer-tokens-and-checkouts.ts";
import { testEach } from "../lib/test-each.ts";
import { compareCodeUnits } from "../org-health/code-unit-order.ts";
import { agents, ROSTER, reviewOrder, world } from "./reviewer-instance-fixture.ts";
import type { UnpreparedTreeCheck } from "./dependency-links.types.ts";

const realFs = { existsSync, readFileSync, mkdirSync, readdirSync, lstatSync, readlinkSync, symlinkSync, rmSync: removeSync };

/** The live shape (#3201): directories that are NOT their names, an unscoped package, a `README.md` beside them, and the primary's own `a11ign` link. */
function renamedWorld() {
  const layout = dependenciesWorld();
  for (const [directory, name] of [["nvda-worker", "@a11ign/screenreader-worker"], ["worker-fleet", "@a11ign/screenreader-fleet"],
    ["pdf", "@a11ign/documents"], ["cli", "a11ign"]]) writePackage(layout.tree, directory, name);
  writeFileSync(join(layout.tree, "packages", "README.md"), "# packages");
  mkdirSync(join(layout.primary, "packages", "cli"), { recursive: true });
  symlinkSync("../packages/cli", join(layout.primary, "node_modules", "a11ign"));
  return layout;
}
/**
 * A package directory of `tree` whose manifest declares `name` (#3201: the link is made by the NAME, so a fixture without one links nothing).
 * @param tree the review tree the package goes into
 * @param directory the directory name under `packages/`
 * @param name the name the manifest declares
 */
function writePackage(tree: string, directory: string, name: string) {
  mkdirSync(join(tree, "packages", directory), { recursive: true });
  writeFileSync(join(tree, "packages", directory, "package.json"), JSON.stringify({ name }));
}
/**
 * A tick checkout with dependencies and a review tree with two packages, on a real disk, so a link is a real link.
 * The reviewer's sandbox cannot write `~/.npm`, so an `npx` in a tree with no `node_modules` fails with `rofs`, and with the tree's dependencies linked in the same `npx` runs.
 * pnpm links a workspace package into the root scope by a relative link into `packages/`, which is what tells it from the registry's.
 */
function dependenciesWorld() {
  const directory = mkdtempSync(join(tmpdir(), "wake-rv-deps-"));
  const primary = join(directory, "primary");
  const tree = join(directory, "reviews", "reviewer-7");
  for (const d of ["node_modules/left-pad", "node_modules/@a11ign", "packages/a", "node_modules/.bin", "node_modules/.cache/rstest", ".venv"]) {
    mkdirSync(join(primary, d), { recursive: true });
  }
  symlinkSync("../../packages/a", join(primary, "node_modules", "@a11ign", "a"));
  writeFileSync(join(primary, "node_modules", ".package-lock.json"), "{}");
  for (const p of ["a", "b"]) writePackage(tree, p, `@a11ign/${p}`);
  return { directory, primary, tree, modules: join(tree, "node_modules") };
}
type DependenciesLayout = ReturnType<typeof dependenciesWorld>;
test("#2498 (1a): the dependency step runs AFTER the tree exists and BEFORE the pane opens, and again on a re-point", () => {
  const scene = world();
  deliver([reviewOrder(2398)], { agents: agents({}), roster: ROSTER }, scene.deps);
  const at = (needle: string) => scene.events.findIndex((event) => event.includes(needle));
  assert.ok(at("worktree add") < at("link /reviews-root/reviewer-2398"), "the tree first: there is nothing to link into before it");
  assert.ok(at("link /reviews-root/reviewer-2398") < at("workspace create"), "and the pane opens on a tree whose Acceptance can run");
  scene.co.push(2398);
  deliver([{ ...reviewOrder(2398), causeKey: "reviewer-2398/draft-awaiting-verdict/pr-2398/eeee5555" }], { agents: agents({ "reviewer-2398": "idle" }), roster: ROSTER }, scene.deps);
  assert.equal(scene.events.filter((event) => event.startsWith("link ")).length, 2, "every head-changing push re-links: the PR may add a package");
});

const UNPREPARED_TREE_CHECKS: UnpreparedTreeCheck[] = [
  { name: "sends nothing", check: ({ out }) => assert.deepEqual(out.sent, []) },
  {
    name: "refuses with the reason",
    check: ({ out }) => assert.match(out.refused[0], /no review dependencies for PR #2398 at \/reviews-root\/reviewer-2398 \(.*node_modules does not exist/),
  },
  {
    name: "opens no pane",
    check: ({ scene }) => assert.equal(scene.herdr.said("workspace create").length, 0, "the pane never opens on a tree that cannot run its Acceptance"),
  },
  {
    name: "does not prompt an existing instance",
    check: ({ again, idle }) => assert.deepEqual([again.sent, idle.herdr.said("agent prompt")], [[], []], "an EXISTING instance is not prompted onto such a tree either"),
  },
  {
    name: "the same order is placed when they can",
    check: ({ control }) => assert.equal(deliver([reviewOrder(2398)], { agents: agents({}), roster: ROSTER }, control.deps).sent.length, 1, "CONTROL: the same order is placed when they can"),
  },
];

testEach("#2498 (1b): a tree whose dependencies could NOT be prepared REFUSES the order -- no pane, no prompt, the reason said", UNPREPARED_TREE_CHECKS, (testCase) => {
  const scene = world({ failLink: true });
  const out = deliver([reviewOrder(2398)], { agents: agents({}), roster: ROSTER }, scene.deps);
  const idle = world({ failLink: true });
  const again = deliver([reviewOrder(2398)], { agents: agents({ "reviewer-2398": "idle" }), roster: ROSTER }, idle.deps);
  const control = world();
  testCase.check({ scene, out, idle, again, control });
});

test("#2498 (1c): `linkReviewDependencies` builds the HYBRID `node_modules` -- third-party and `.bin` to the tick's checkout, "
  + "`@a11ign/*` to THIS tree, and never `.cache`", () => {
  const layout = dependenciesWorld();
  try {
    assertHybridModulesLinked(layout);
  } finally {
    removeSync(layout.directory, { recursive: true, force: true });
  }
});

function assertHybridModulesLinked(layout: DependenciesLayout) {
  assert.equal(linkReviewDependencies({ path: layout.tree, repoRoot: layout.primary }), null);
  assert.deepEqual(readdirSync(layout.modules).toSorted(compareCodeUnits), [".bin", "@a11ign", "left-pad"],
    "exactly these: `.cache` is where the instance's npm cache lives, and a link there would send its writes to the primary");
  for (const entry of ["left-pad", ".bin"]) assert.equal(readlinkSync(join(layout.modules, entry)), join(layout.primary, "node_modules", entry));
  assert.deepEqual(readdirSync(join(layout.modules, "@a11ign")).toSorted(compareCodeUnits), ["a", "b"], "one per package of THIS tree");
  assert.equal(readlinkSync(join(layout.modules, "@a11ign", "a")), join(layout.tree, "packages", "a"),
    "to the review tree's source, which `assert-glob-not-empty --run` requires (#2378), and not the primary's `@a11ign/a`");
  assert.equal(readlinkSync(join(layout.tree, ".venv")), join(layout.primary, ".venv"), "and the Python leg's environment");
  assert.equal(readlinkSync(join(layout.primary, "node_modules", "@a11ign", "a")), "../../packages/a", "nothing was written into the primary");
  assert.equal(existsSync(join(layout.primary, "node_modules", ".cache", "rstest")), true);
}

test("#2498 (1d): it is IDEMPOTENT, follows a PR that adds or removes a package, and replaces a wrong entry", () => {
  const layout = dependenciesWorld();
  try {
    assertRelinkIsIdempotent(layout);
  } finally {
    removeSync(layout.directory, { recursive: true, force: true });
  }
});

function assertRelinkIsIdempotent(layout: DependenciesLayout) {
  linkReviewDependencies({ path: layout.tree, repoRoot: layout.primary });
  const writes: string[] = [];
  assert.equal(linkReviewDependencies({ path: layout.tree, repoRoot: layout.primary, fs: countingFs(writes) as never }), null);
  assert.deepEqual(writes, [], "a second run on a right tree writes nothing: it runs on every push");

  removeSync(join(layout.tree, "packages", "b"), { recursive: true });
  writePackage(layout.tree, "c", "@a11ign/c");
  linkReviewDependencies({ path: layout.tree, repoRoot: layout.primary });
  assert.deepEqual(readdirSync(join(layout.modules, "@a11ign")).toSorted(compareCodeUnits), ["a", "c"], "b's link is gone, c's is there");

  removeSync(join(layout.modules, "left-pad"));
  mkdirSync(join(layout.modules, "left-pad"));
  writeFileSync(join(layout.modules, "left-pad", "stale.txt"), "x");
  linkReviewDependencies({ path: layout.tree, repoRoot: layout.primary });
  assert.equal(readlinkSync(join(layout.modules, "left-pad")), join(layout.primary, "node_modules", "left-pad"), "a wrong real directory is replaced");
  assert.equal(existsSync(join(layout.primary, "node_modules", "left-pad")), true, "and the primary's is untouched");
}

/**
 * `realFs` that counts what it WROTE, so a second run can be shown to write nothing.
 * @param writes the list each write is appended to
 */
function countingFs(writes: string[]) {
  return { ...realFs,
    symlinkSync: (...a: Parameters<typeof symlinkSync>) => { writes.push(`symlink ${a[1]}`); return symlinkSync(...a); },
    rmSync: (...a: Parameters<typeof removeSync>) => { writes.push(`rm ${a[0]}`); return removeSync(...a); } };
}

const SCOPE = "@a11ign";
const RENAMED = ["documents", "screenreader-fleet", "screenreader-worker"];

test("#3201 (1): each package is linked under the name its `package.json` DECLARES, into THIS tree -- scoped under `@a11ign`, unscoped directly", () => {
  const layout = renamedWorld();
  try {
    assertEachPackageLinkedByItsName(layout);
  } finally {
    removeSync(layout.directory, { recursive: true, force: true });
  }
});

function assertEachPackageLinkedByItsName(layout: DependenciesLayout) {
  assert.equal(linkReviewDependencies({ path: layout.tree, repoRoot: layout.primary }), null);
  assert.deepEqual(readdirSync(join(layout.modules, SCOPE)).toSorted(compareCodeUnits), ["a", "b", ...RENAMED].toSorted(compareCodeUnits), "by name, and the directory names are not among them");
  assert.equal(readlinkSync(join(layout.modules, SCOPE, "screenreader-worker")), join(layout.tree, "packages", "nvda-worker"));
  assert.equal(readlinkSync(join(layout.modules, SCOPE, "screenreader-fleet")), join(layout.tree, "packages", "worker-fleet"));
  assert.equal(readlinkSync(join(layout.modules, SCOPE, "documents")), join(layout.tree, "packages", "pdf"));
  assert.equal(readlinkSync(join(layout.modules, "a11ign")), join(layout.tree, "packages", "cli"), "the unscoped package lands directly in `node_modules/`");
  assert.equal(existsSync(join(layout.modules, SCOPE, "cli")), false, "and not as `@a11ign/cli`");
  assert.equal(existsSync(join(layout.modules, "a11ign", "package.json")), true, "POSITIVE: the link resolves to a real package of this tree");
}

test("#3201 (2): an entry with no readable manifest is SKIPPED -- no link, no reason, no throw", () => {
  const layout = renamedWorld();
  try {
    assertUnreadableEntriesSkipped(layout);
  } finally {
    removeSync(layout.directory, { recursive: true, force: true });
  }
});

function assertUnreadableEntriesSkipped(layout: DependenciesLayout) {
  mkdirSync(join(layout.tree, "packages", "no-manifest"));
  mkdirSync(join(layout.tree, "packages", "broken-json"));
  writeFileSync(join(layout.tree, "packages", "broken-json", "package.json"), "{ not json");
  writePackage(layout.tree, "nameless", undefined as never);
  writePackage(layout.tree, "numeric", 42 as never);
  writePackage(layout.tree, "traversal", "../escape");
  assert.equal(linkReviewDependencies({ path: layout.tree, repoRoot: layout.primary }), null, "a tree that is otherwise right is still given its dependencies");
  assert.deepEqual(readdirSync(join(layout.modules, SCOPE)).toSorted(compareCodeUnits), ["a", "b", ...RENAMED].toSorted(compareCodeUnits), "none of them, and not `README.md`");
  assert.deepEqual(readdirSync(layout.modules).toSorted(compareCodeUnits), [".bin", SCOPE, "a11ign", "left-pad"], "nor anything beside the scope");
  assert.equal(existsSync(join(layout.tree, "escape")) || existsSync(join(layout.directory, "reviews", "escape")), false);
  assert.equal(existsSync(join(layout.modules, SCOPE, "screenreader-worker")), true, "CONTROL: the entries around the skipped ones were linked");
}

test("#3201 (3): the unscoped link is THIS tree's, never the primary's -- even over a wrong one an earlier run made", () => {
  const layout = renamedWorld();
  try {
    assertUnscopedLinkBelongsToTree(layout);
  } finally {
    removeSync(layout.directory, { recursive: true, force: true });
  }
});

function assertUnscopedLinkBelongsToTree(layout: DependenciesLayout) {
  assert.equal(lstatSync(join(layout.primary, "node_modules", "a11ign")).isSymbolicLink(), true, "CONTROL: the primary holds an `a11ign` the first loop would relink");
  mkdirSync(layout.modules, { recursive: true });
  symlinkSync(join(layout.primary, "node_modules", "a11ign"), join(layout.modules, "a11ign"));
  assert.equal(linkReviewDependencies({ path: layout.tree, repoRoot: layout.primary }), null);
  assert.equal(readlinkSync(join(layout.modules, "a11ign")), join(layout.tree, "packages", "cli"), "the tree's `packages/cli`, never the tick's checkout");
  assert.equal(readlinkSync(join(layout.primary, "node_modules", "a11ign")), "../packages/cli", "and the primary's own link is untouched");
}

test("#3201 (4): a link whose package is gone or was renamed is REMOVED, `node_modules/a11ign` included; a second run on a right tree writes nothing", () => {
  const layout = renamedWorld();
  try {
    assertStaleLinksRemoved(layout);
  } finally {
    removeSync(layout.directory, { recursive: true, force: true });
  }
});

function assertStaleLinksRemoved(layout: DependenciesLayout) {
  mkdirSync(join(layout.modules, SCOPE), { recursive: true });
  symlinkSync(join(layout.tree, "packages", "nvda-worker"), join(layout.modules, SCOPE, "nvda-worker"));
  linkReviewDependencies({ path: layout.tree, repoRoot: layout.primary });
  assert.equal(lstatSync(join(layout.modules, SCOPE, "nvda-worker"), { throwIfNoEntry: false }), undefined,
    "a stale `@a11ign/nvda-worker` from an earlier run does not survive");
  const writes: string[] = [];
  assert.equal(linkReviewDependencies({ path: layout.tree, repoRoot: layout.primary, fs: countingFs(writes) as never }), null);
  assert.deepEqual(writes, [], "(d) a second run on a right tree writes nothing, the primary's `a11ign` and the renamed packages included");

  writeFileSync(join(layout.tree, "packages", "pdf", "package.json"), JSON.stringify({ name: "@a11ign/pdf-renamed" }));
  removeSync(join(layout.tree, "packages", "cli"), { recursive: true });
  linkReviewDependencies({ path: layout.tree, repoRoot: layout.primary });
  assert.deepEqual(readdirSync(join(layout.modules, SCOPE)).toSorted(compareCodeUnits), ["a", "b", "pdf-renamed", "screenreader-fleet", "screenreader-worker"],
    "the old name `documents` is gone and the new one is there");
  assert.equal(lstatSync(join(layout.modules, "a11ign"), { throwIfNoEntry: false }), undefined, "the package is gone, so is its link, and the primary's is not put in its place");
  assert.equal(readdirSync(layout.modules).includes("left-pad"), true, "CONTROL: third-party links are not mistaken for stale ones");
}

test("#3201 (5c): a tree whose directories ARE their names links as it always did", () => {
  const layout = dependenciesWorld();
  try {
    assertDirectoryNamesLinkAsBefore(layout);
  } finally {
    removeSync(layout.directory, { recursive: true, force: true });
  }
});

function assertDirectoryNamesLinkAsBefore(layout: DependenciesLayout) {
  assert.equal(linkReviewDependencies({ path: layout.tree, repoRoot: layout.primary }), null);
  assert.deepEqual(readdirSync(join(layout.modules, SCOPE)).toSorted(compareCodeUnits), ["a", "b"]);
  assert.equal(readlinkSync(join(layout.modules, SCOPE, "a")), join(layout.tree, "packages", "a"));
}

test("#2498 (1e): it answers WHY, never throws -- no dependencies in the tick's checkout, no `packages/`, or a write that fails", () => {
  const layout = dependenciesWorld();
  try {
    assertLinkAnswersWhy(layout);
  } finally {
    removeSync(layout.directory, { recursive: true, force: true });
  }
});

function assertLinkAnswersWhy(layout: DependenciesLayout) {
  const nowhere = join(layout.directory, "nowhere");
  assert.match(String(linkReviewDependencies({ path: layout.tree, repoRoot: nowhere })),
    /nowhere\/node_modules does not exist: the tick's own checkout has no dependencies to link/);
  removeSync(join(layout.tree, "packages"), { recursive: true });
  assert.match(String(linkReviewDependencies({ path: layout.tree, repoRoot: layout.primary })), /could not link dependencies into .*node_modules: ENOENT/);
  writePackage(layout.tree, "a", "@a11ign/a");
  const broken = { ...realFs, symlinkSync: () => { throw new Error("EROFS: read-only file system\nmore"); } };
  assert.match(String(linkReviewDependencies({ path: layout.tree, repoRoot: layout.primary, fs: broken as never })),
    /could not link dependencies into .*node_modules: EROFS: read-only file system$/);
  assert.equal(linkReviewDependencies({ path: layout.tree, repoRoot: layout.primary }), null, "CONTROL: the same trees link when nothing is wrong");
}
