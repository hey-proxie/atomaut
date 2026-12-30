/**
 * COPIED FROM `packages/guards/src/walk-scope.ts` at 42cfb887d (#2623, child 5 of #69; ADR 0040, decision 4): the tool's own copy, and the ONE copy the tool keeps (a11ign/agent-org#522).
 * The product keeps its original and the two can drift, with no cross-repository pin: `agent-org-outward-edges.test.ts` compares them.
 * CHANGED FROM THE ORIGINAL, 461 NAMED LINES:
 * - its dynamic import of ci-changed, which was `../../../scripts/ci-changed.ts` and is now `@hey-proxie/toolchain/lib/ci-changed`, the tool's declared dependency
 * - its REPO_ROOT computation, now the project's checkout (`HOME_CHECKOUT`, refused by name when blank: a ticket-only host has no project tree, HEY-149) and not a count of directories up from `src` (#3074)
 * - the original's JSDoc type annotations (`@param`, `@returns`, `@type`, `@typedef`), which this copy writes as TypeScript syntax or drops (the `js-to-ts` sweep, agent-org#431), the renamed locals (A11-528) and the bodies moved into functions of their own (A11-524). The count is the reader's own, 461 lines of the original with no counterpart here, and a ceiling.
 * - the git command line's reading (`GIT_OPTION_WITH_VALUE` to `gitInvocation`), moved into `src/lib/walk-scope/git-command-line.ts`, and the observer's allowlists and the refusal's wording (`WHOLE_REPOSITORY` to `remedyFor`), moved into `src/lib/walk-scope/allowlists-and-refusal.ts`
 * - the observer itself, moved into `src/lib/walk-scope/`: its state (`observer-state.ts`), the checkout's paths (`project-tree.ts`), what a call records (`record-paths.ts`, `record-processes.ts`), and the wrappers and their installing (`observed-wrapper.ts`, `observed-routes.ts`, `install.ts`); the functions that record take the state as their first argument. This file keeps the installing on import and the declared scope's check
 * - its comments, which this repository's lint wants in blocks on declarations
 * ==== end of copy header ====
 */
/** IMPORT THIS FIRST in a declaring guard. ES module bodies evaluate in import order, so a read made by a module imported above this one happens before the observer is installed and is not seen. `declared-walk-scope.test.ts` pins the ordering. */
import type * as fsModule from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join, relative } from "node:path";
import { after } from "node:test";
import { fileURLToPath } from "node:url";

import { inScope, parseWalkScope } from "@hey-proxie/toolchain/lib/walk-scope-declaration";

import { compareCodeUnits } from "./code-unit-order.ts";
import type { TrackedWork, WalkScopeState } from "./walk-scope.types.ts";
import { isUnboundedRead, namedSample, remedyFor } from "./walk-scope/allowlists-and-refusal.ts";
import { install } from "./walk-scope/install.ts";
import { fsOriginals, installedState, OBSERVED } from "./walk-scope/observer-state.ts";
import { REPO_ROOT } from "./walk-scope/project-tree.ts";

export { DECLARER_BUILTINS, ESM_UNSYNCED, NOT_WRAPPED, WHOLE_REPOSITORY } from "./walk-scope/allowlists-and-refusal.ts";
export { inScope, parseWalkScope } from "@hey-proxie/toolchain/lib/walk-scope-declaration";

const require = createRequire(import.meta.url);
/** Loaded through `require`, so it is the object whose functions the observer replaces, not an ES module's frozen view of it. */
const fs: typeof fsModule = require("node:fs");

/** One observer per process, not per copy of this module: under rstest a test file and its imports are bundled into two instances, and only the copy preloaded before the bundle installs before a test binds a built-in. So the second copy takes the state of the first, with its unwrapped `fs` functions, whose lookups would otherwise be recorded as the guard's reads. */
const INSTALLED = installedState();
const STATE: WalkScopeState = INSTALLED ?? { observedReads: new Set(), originals: fsOriginals() };
if (INSTALLED === undefined) install(STATE);

/** Is `function_` one of this module's wrappers? The exhaustiveness test asks this of every function it finds. */
export function isObserved(function_: unknown) {
  return typeof function_ === "function" && Object.hasOwn(function_, OBSERVED);
}

/**
 * The paths read while `run` runs, and only those -- how `declared-walk-scope.test.ts` proves each route is seen. Tested against `readsSoFar()` instead, a path something else had already read would pass vacuously.
 * @param run the work whose reads are collected
 */
export async function readsDuring(run: TrackedWork): Promise<string[]> {
  const outer = STATE.observedReads;
  STATE.observedReads = new Set();
  return collectThenRestore(run, outer);
}

async function collectThenRestore(run: TrackedWork, outer: typeof STATE.observedReads): Promise<string[]> {
  try {
    await run();
    return [...STATE.observedReads].toSorted(compareCodeUnits);
  } finally {
    for (const path of STATE.observedReads) outer.add(path);
    STATE.observedReads = outer;
  }
}

/**
 * Register the guard's own check: once every test in the file has run, anything it read outside its declared scope fails the file. The scope is parsed from the file's source, not passed in, so the check tests the literal the selector reads: two copies of one fact can differ. The parser lives in the toolchain so the selector can read declarations without installing this module.
 * Undeclared means unbounded: a guard that declares nothing is never narrowed, since a wrong narrowing would silently stop it running. The check registers through ESM `node:test`, not `require`, because under rstest a `require` of it is not redirected and its `after` never fires.
 * A read set is verified only on the runs where the guard runs, in the environment it ran in.
 * @param testUrl the declaring guard's `import.meta.url`
 */
export async function declareWalkScope(testUrl: string) {
  const testPath = fileURLToPath(testUrl);
  const scope = parseWalkScope(fs.readFileSync(testPath, "utf8"));
  if (scope === null) {
    throw new Error(`walk-scope: ${relative(REPO_ROOT, testPath)} calls declareWalkScope but declares no WALK_SCOPE`);
  }
  after(() => verifyDeclaredScope(testPath, scope));
}

/**
 * Checks the reads taken when the tests finished against the scope and the guard's own import closure. The snapshot comes first, before this check reads anything itself, since its own lookups would otherwise count as the guard's reads.
 * @param testPath the declaring guard's file, absolute
 * @param scope the repo-relative paths the declaration covers
 */
async function verifyDeclaredScope(testPath: string, scope: readonly string[]) {
  const reads = readsSoFar();
  const own = await importClosureOf(testPath);
  const outside = readsOutsideScope(reads, scope, own);
  if (outside.length > 0) {
    throw new Error(`${relative(REPO_ROOT, testPath)} declares WALK_SCOPE ${JSON.stringify(scope)} and read `
      + `${outside.length} path(s) outside it: ${namedSample(outside)}. ${remedyFor(outside)}`);
  }
}

/**
 * The repo-relative files of the guard's own import closure, with the runner's own paths. Its modules are imported dynamically, so the selector's module graph never loads ahead of the observer in a declarer's import order.
 * @param testPath the declaring guard's file, absolute
 */
async function importClosureOf(testPath: string) {
  const [{ sourceClosure, packageIndex }, { knownPackages }] = await Promise.all(
    [import("@hey-proxie/toolchain/lib/walk-scope-discovery"), import("@hey-proxie/toolchain/lib/ci-changed")]);
  const packages = packageIndex(REPO_ROOT, knownPackages(REPO_ROOT), { scope: "@atomaut", names: ["atomaut", "atomaut-ui"] });
  const own = new Set([...sourceClosure(testPath, REPO_ROOT, packages)]
    .map((absolute) => relative(REPO_ROOT, absolute)));
  for (const path of runnerOwnedPaths(testPath)) own.add(path);
  return own;
}

/**
 * Paths a TEST RUNNER reads on a test file's behalf, which are the runner's and not the guard's population.
 * rstest looks for `__snapshots__/<file>.snap` beside every test file it runs, so a declarer whose scope does not contain its own directory failed its check on that probe alone.
 * @param testPath absolute
 * @returns repo-relative
 */
export function runnerOwnedPaths(testPath: string): string[] {
  return [relative(REPO_ROOT, join(dirname(testPath), "__snapshots__", `${basename(testPath)}.snap`))];
}

/**
 * The reads a declaration does not cover: outside the scope and outside the guard's own import closure.
 * The closure is excluded because a change to it already selects the guard PRECISELY, whatever its scope -- reading its own imports is not a population, it is the guard's code.
 * @param reads repo-relative
 * @param scope repo-relative paths the declaration covers
 * @param ownFiles repo-relative paths in the guard's import closure
 */
export function readsOutsideScope(reads: readonly string[], scope: readonly string[], ownFiles: ReadonlySet<string>) {
  return reads.filter((path) => isUnboundedRead(path) || (!ownFiles.has(path) && !inScope(path, scope)));
}

/** Every repo-relative path read since this module was imported. */
export function readsSoFar() {
  return [...STATE.observedReads].toSorted(compareCodeUnits);
}
