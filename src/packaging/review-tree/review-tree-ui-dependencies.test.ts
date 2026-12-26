// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: pnpm -- the install is a recording stand-in over a temporary disk; nothing here reaches a registry, a browser download or GitHub
/**
 * `linkReviewTreeAsync` makes the install and the browser step itself, since the reviewer's sandbox cannot write `~/.cache` to fetch the browser.
 * It does so only in the async start, because the synchronous one runs on the board's thread and must stay spawn-free.
 */
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { uiSteps } from "../../ticket-mode/reviewer-gate/review-install.ts";
import { linkReviewTreeAsync } from "../../ticket-mode/reviewer-gate/reviewer-start-async.ts";
import type { Cleanup, PnpmStep } from "./review-tree-ui-dependencies.types.ts";

const realFs = { existsSync, readFileSync, mkdirSync, readdirSync, lstatSync, readlinkSync, symlinkSync, rmSync };
const cleanups: Cleanup[] = [];
afterEach(() => { while (cleanups.length > 0) cleanups.pop()?.(); });

/**
 * A tick's checkout with root dependencies, and a review tree that has a `ui/` package when `ui` says so, with a lockfile of its own when `lock` says so.
 *
 * @param given the options a test sets
 * @param given.ui whether the review tree has a `ui/` package
 * @param given.lock whether that package has a lockfile of its own
 */
function world({ ui = true, lock = true } = {}) {
  const directory = temporaryDirectory("review-tree-ui-");
  const primary = join(directory, "primary");
  const tree = join(directory, "tree");
  mkdirSync(join(primary, "node_modules", "yaml"), { recursive: true });
  mkdirSync(join(primary, "packages"), { recursive: true });
  mkdirSync(join(tree, "packages"), { recursive: true });
  if (ui) {
    writeUiManifest(tree);
    if (lock) writeFileSync(join(tree, "ui", "pnpm-lock.yaml"), "lockfileVersion: '9.0'\n");
  }
  return { primary, tree };
}

function writeUiManifest(tree: string) {
  mkdirSync(join(tree, "ui"), { recursive: true });
  writeFileSync(join(tree, "ui", "package.json"), JSON.stringify({ name: "atomaut-ui", devDependencies: { "playwright-core": "1.0.0" } }));
}

/**
 * An install that records `<cwd relative to the tree> pnpm <args>` and, for `install`, lays the `ui/node_modules` a real one would.
 *
 * @param tree the review tree the calls are recorded against
 * @param failOn an argument that makes the call throw, or none
 */
function recordingInstall(tree: string, failOn?: string) {
  const calls: string[] = [];
  const run = ({ cwd, args }: PnpmStep) => {
    calls.push(`${cwd.slice(tree.length + 1)}: ${args.join(" ")}`);
    if (failOn !== undefined && args.includes(failOn)) throw new Error(`ERR_PNPM_TEST ${failOn} failed`);
    if (args[0] === "install") mkdirSync(join(cwd, "node_modules"), { recursive: true });
  };
  return { calls, async: async (step: PnpmStep) => run(step) };
}

const INSTALL = "ui: install --frozen-lockfile --ignore-scripts";
const BROWSER = "ui: exec playwright-core install chromium";

test("a tree with a ui/ package gets ui/node_modules and the Playwright browser from the tick, in that order", async () => {
  const paths = world();
  const install = recordingInstall(paths.tree);
  assert.equal(await linkReviewTreeAsync({ path: paths.tree, repoRoot: paths.primary, fs: realFs as never, install: install.async }), null);
  assert.deepEqual(install.calls, [INSTALL, BROWSER], "the install, then the browser");
  assert.ok(existsSync(join(paths.tree, "ui", "node_modules")), "ui/node_modules is in the tree");
  assert.ok(existsSync(join(paths.tree, "node_modules", "yaml")), "the root links are still made");
});

test("a tree with no ui/ package runs no install and no browser step", async () => {
  const paths = world({ ui: false });
  const install = recordingInstall(paths.tree);
  assert.equal(await linkReviewTreeAsync({ path: paths.tree, repoRoot: paths.primary, fs: realFs as never, install: install.async }), null);
  assert.deepEqual(install.calls, []);
  assert.deepEqual(uiSteps(realFs as never, paths.tree), []);
});

test("a ui/ package that declares no Playwright gets its install and no browser", () => {
  const paths = world();
  writeFileSync(join(paths.tree, "ui", "package.json"), JSON.stringify({ name: "atomaut-ui" }));
  assert.deepEqual(uiSteps(realFs as never, paths.tree).map((step) => step.args[0]), ["install"]);
});

test("a ui/ package with no lockfile inside a pnpm workspace is installed on its own, never as a member", () => {
  const paths = world({ lock: false });
  writeFileSync(join(paths.tree, "pnpm-workspace.yaml"), "packages:\n  - ui\n");
  assert.deepEqual(uiSteps(realFs as never, paths.tree)[0]?.args, ["install", "--no-lockfile", "--ignore-scripts", "--ignore-workspace"]);
});

test("a ui/ package with no lockfile of its own is installed without one", () => {
  const paths = world({ lock: false });
  assert.deepEqual(uiSteps(realFs as never, paths.tree)[0]?.args, ["install", "--no-lockfile", "--ignore-scripts"]);
});

test("an install that fails starts the tree with a note naming it, the browser step is not tried, and nothing is refused", async () => {
  const paths = world();
  const install = recordingInstall(paths.tree, "install");
  const answer = await linkReviewTreeAsync({ path: paths.tree, repoRoot: paths.primary, fs: realFs as never, install: install.async });
  assert.match(JSON.stringify(answer), /note.*pnpm install --frozen-lockfile --ignore-scripts.*in .*\/ui failed.*UI tests here/);
  assert.deepEqual(install.calls, [INSTALL]);
});

test("a browser that cannot be installed is a note naming it", async () => {
  const paths = world();
  const install = recordingInstall(paths.tree, "chromium");
  assert.match(JSON.stringify(await linkReviewTreeAsync({ path: paths.tree, repoRoot: paths.primary, fs: realFs as never, install: install.async })), /pnpm exec playwright-core install chromium.*in .*\/ui failed/);
});

test("a tick checkout with no dependencies is refused before any ui/ step runs", async () => {
  const paths = world();
  mkdirSync(join(paths.tree, "packages", "a"), { recursive: true });
  writeFileSync(join(paths.tree, "packages", "a", "package.json"), JSON.stringify({ name: "a", dependencies: { yaml: "1" } }));
  rmSync(join(paths.primary, "node_modules"), { recursive: true });
  const install = recordingInstall(paths.tree);
  assert.match(String(await linkReviewTreeAsync({ path: paths.tree, repoRoot: paths.primary, fs: realFs as never, install: install.async })), /does not exist/);
  assert.deepEqual(install.calls, []);
});
