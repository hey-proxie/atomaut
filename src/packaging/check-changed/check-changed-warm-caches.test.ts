// eslint-disable-next-line clean-code/ai-no-inline-comments -- the acceptance gate reads this declaration only from a line comment
// no-token: none -- runs `git` and this tree's `eslint` over repositories this file builds in temporary directories; nothing reaches `gh`, `herdr` or the network
/**
 * What is seeded and published, over a stand-in for git's one answer; the runs that lint, typecheck and ask git are in `check-changed-warm-caches.e2e.test.ts`.
 *
 * A NEW WORKTREE STARTS FROM THE MAIN CLONE'S TYPECHECK AND LINT CACHES (HEY-298, `scripts/warm-caches.ts`).
 *
 * Each case is a clone in a temporary directory with a linked worktree of it. The lint cases use a rule that records every file it is asked to lint, so a result served from the cache is one
 * the rule never saw.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { main } from "../../../scripts/check-changed-program.ts";
import { lintCacheFile, lintCacheKey } from "../../../scripts/lint-cache.ts";
import { KEPT_LINT_SEEDS, publishCaches, seedCaches, standInGitCommonDirectory, TSC_CACHE } from "../../../scripts/warm-caches.ts";
import { temporaryDirectory } from "../../lib/temporary-fixture.ts";
import { compareCodeUnits } from "../../work-gate/code-unit-order.ts";
import type { CloneProject, PackageManifestScripts } from "./check-changed-warm-caches.types.ts";

const REPO = fileURLToPath(new URL("../../../", import.meta.url));
const SEEDS = join("node_modules", ".cache", "check-seed");


test("a cache the checkout already has is never replaced", () => {
  const project = clone({ "package.json": "{}" }, { [TSC_CACHE]: "seeded" });
  publishCaches(project.main, { typecheck: true, wholeTreeLint: false }, () => {});
  const linked = project.worktree();
  write(linked, { [TSC_CACHE]: "own" });
  seedCaches(linked, () => {});
  assert.equal(readFileSync(join(linked, TSC_CACHE), "utf8"), "own");
});

test("each seed that is missing is one line, and nothing is written", () => {
  const project = clone({ "package.json": "{}" });
  const said: string[] = [];
  const linked = project.worktree();
  seedCaches(linked, (line) => void said.push(line));
  assert.equal(said.length, 2, said.join("\n"));
  assert.match(said[0], /^check:changed: no typecheck cache seed: ENOENT[^\n]*$/);
  assert.match(said[1], /^check:changed: no lint cache seed: ENOENT[^\n]*$/);
  assert.equal(existsSync(join(linked, TSC_CACHE)), false);
});

test("a seed that cannot be written is one line, and publishing does not throw", () => {
  const project = clone({ "package.json": "{}" }, { [TSC_CACHE]: "built", [join("node_modules", ".cache", "check-seed")]: "a file where the folder goes" });
  const said: string[] = [];
  publishCaches(project.main, { typecheck: true, wholeTreeLint: false }, (line) => void said.push(line));
  assert.equal(said.length, 1, said.join("\n"));
  assert.match(said[0], /^check:changed: no typecheck cache seed: /);
});

test("the lint seeds of the newest keys are kept, another run's half-written one is left, and a worktree takes no seed of another key", () => {
  const project = clone({ "package.json": "{}", "pnpm-lock.yaml": "0\n" });
  const seeds = join(project.main, SEEDS);
  const publish = (version: number): string => {
    write(project.main, { "pnpm-lock.yaml": `${version}\n` });
    const key = lintCacheKey(project.main);
    write(project.main, { [join("node_modules", ".cache", "eslint", key, "results")]: "[]" });
    publishCaches(project.main, { typecheck: false, wholeTreeLint: true }, () => {});
    utimesSync(join(seeds, `eslint-${key}`), version, version);
    return `eslint-${key}`;
  };
  write(seeds, { "eslint-0123.99.tmp": "half" });
  const published = Array.from({ length: KEPT_LINT_SEEDS + 2 }, (_, version) => publish(version + 1));
  assert.deepEqual(readdirSync(seeds).toSorted(compareCodeUnits), ["eslint-0123.99.tmp", ...published.slice(-KEPT_LINT_SEEDS)].toSorted(compareCodeUnits));
  const linked = project.worktree();
  write(linked, { "pnpm-lock.yaml": "another\n" });
  seedCaches(linked, () => {});
  const cacheFile = lintCacheFile(linked, lintCacheKey(linked));
  assert.equal(existsSync(cacheFile), false);
});

/**
 * A typecheck stage that fails, after it has written the build info it would publish.
 * @param root the checkout the stage runs in
 */
const failingExecute = async (root: string) => {
  write(root, { [TSC_CACHE]: "broken" });
  return { stages: [{ name: "typecheck", status: 1, ms: 0 }], wallMs: 0 };
};

/** A plan for a change that selects no test and lints no file. */
const emptyPlan = () => ({ base: "0".repeat(40), changed: [], lint: { kind: "files" as const, files: [] }, tests: { kind: "selected" as const, tests: [], unreached: [] }, suite: 0 });

test("check:changed publishes nothing from a typecheck that failed", async () => {
  const project = clone({ "package.json": "{}" });
  assert.equal(await main([], project.main, { acts: { plan: emptyPlan, tree: () => "a-tree", execute: failingExecute, seed: seedCaches, publish: publishCaches } }), 1);
  assert.equal(existsSync(join(project.main, SEEDS, "typecheck.tsbuildinfo")), false);
});

test("a seeded lint cache names the files of the checkout that takes it, not of the clone that published it", () => {
  const project = clone({ "package.json": "{}" });
  const key = lintCacheKey(project.main);
  write(project.main, { [join("node_modules", ".cache", "eslint", key, "results")]: JSON.stringify({ [join(project.main, "src", "a.js")]: 1 }) });
  publishCaches(project.main, { typecheck: false, wholeTreeLint: true }, () => {});
  const linked = project.worktree();
  seedCaches(linked, () => {});
  const cacheFile = lintCacheFile(linked, lintCacheKey(linked));
  assert.deepEqual(JSON.parse(readFileSync(cacheFile, "utf8")), { [join(linked, "src", "a.js")]: 1 });
});

test("the seeded build info is the one `npm run typecheck` writes", () => {
  const scripts = (JSON.parse(readFileSync(join(REPO, "package.json"), "utf8")) as PackageManifestScripts).scripts;
  assert.ok(scripts.typecheck.endsWith(`--tsBuildInfoFile ${TSC_CACHE}`), scripts.typecheck);
});

test("a checkout whose shared git directory is not a main clone's `.git`, or that git cannot name, takes no seed and publishes none", () => {
  for (const answer of [null, "/repositories/bare.git"]) assertNoMainClone(answer);
});

function assertNoMainClone(answer: string | null): void {
  const project = clone({ "package.json": "{}" }, { [TSC_CACHE]: "built" });
  standInGitCommonDirectory(() => answer);
  const said: string[] = [];
  publishCaches(project.main, { typecheck: true, wholeTreeLint: false }, (line) => void said.push(line));
  assert.deepEqual(said, ["check:changed: no typecheck cache seed: this checkout has no main clone"], String(answer));
}

/**
 * A clone holding `files`, and a function that adds a linked worktree of it, each with `installed` under its own `node_modules`. No repository is made: git's one answer is stood in for.
 */
function clone(files: Record<string, string>, installed: Record<string, string> = {}): CloneProject {
  const scratch = realpathSync(temporaryDirectory("warm-caches-"));
  const root = join(scratch, "main");
  write(root, { ...files, ...installed });
  const linked = join(scratch, "linked");
  standInGitCommonDirectory((at) => ([root, linked].includes(at) ? join(root, ".git") : null));
  return {
    main: root,
    worktree: () => {
      write(linked, { ...files, ...installed });
      return linked;
    },
  };
}

function write(root: string, files: Record<string, string>): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
}
