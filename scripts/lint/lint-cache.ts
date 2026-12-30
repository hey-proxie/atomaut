import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

import { compareCodeUnits } from "../../src/lib/code-unit-order.ts";
import { isStartedAs } from "../../src/suite-slots/suite-slots-program.ts";
import type { DeclaredManifest, InstalledManifest, LintResult, LintRun } from "./lint-cache.types.ts";
import { memoryLimit } from "./memory-limit.ts";

/** Whether the module at `metaUrl` is the script node was started on. */
export const isEntryScript = isStartedAs;

/** What `npm run lint` lints: the scope `eslint.config.ts` covers, `plugins/` and `ui/` included (`ci-lint-job.test.ts` and `ci-ui-job.test.ts` hold it). */
export const LINT_TARGETS = ["src", "scripts", "plugins", "ui", "package.json", "eslint.config.ts"] as const;

const CACHE_ROOT = join("node_modules", ".cache", "eslint");
const KEY_LENGTH = 16;
/** The packages whose installed version is part of the key: ESLint itself, every plugin and config of it, the loader for `eslint.config.ts`, and TypeScript. */
const KEYED_PACKAGE = /eslint|^jiti$|^typescript$/;

/**
 * The files whose text is part of the key: the config, the lockfile, and the data the config reads. `eslint.config.ts` reads `blocking-calls.baseline.json` for the files its blocking-call
 * ban leaves out (A11-433), and `test-spawns.baseline.json` for the test files its test-spawn ban leaves out, so a file dropped from either list must be linted again although neither it nor the config changed. `eslint-suppressions.json` is ESLint's bulk
 * suppressions, the reports the tree had when each lint config was adopted: a report it no longer covers must fail the next run. `lint-rules-to-adopt.json` names the rules that are off,
 * so a rule taken off that list must be run on every file.
 */
const CONFIG_INPUTS = ["eslint.config.ts", "pnpm-lock.yaml", "blocking-calls.baseline.json", "test-spawns.baseline.json", "eslint-suppressions.json", "lint-rules-to-adopt.json"] as const;

const readTextOrMissing = (path: string): string => (existsSync(path) ? readFileSync(path, "utf8") : "<missing>");

/** The ESLint entry script installed for `root`, which `node` runs. */
export const eslintEntryOf = (root: string): string => {
  const requireFrom = createRequire(join(root, "package.json"));
  return join(dirname(requireFrom.resolve("eslint/package.json")), "bin", "eslint.js");
};

/** The directory, under the checkout at `root`, of the cache of `key`. */
export const lintCacheDirectory = (root: string, key: string): string => join(root, CACHE_ROOT, key);

/**
 * The file ESLint is given as `--cache-location` for the cache of `key` in the checkout at `root`. A directory would make ESLint name the file after the checkout's path, and a cache copied from another checkout would never be found (HEY-298).
 */
export const lintCacheFile = (root: string, key: string): string => join(lintCacheDirectory(root, key), "results");

/**
 * Run ESLint over `targets` with the cache keyed by the current inputs. Its output goes to the caller's terminal unless the run asks for it captured.
 * @param run what to lint and how: the checkout, the ESLint to run, its targets and any extra arguments
 */
export function runKeyedEslint(run: LintRun): LintResult {
  const key = lintCacheKey(run.root);
  removeStaleLintCaches(run.root, key);
  const isCaptured = run.output === "captured";
  const result = spawnSync(process.execPath, eslintArguments(run, key), { cwd: run.root, env: run.env ?? process.env, stdio: isCaptured ? "pipe" : "inherit", encoding: "utf8" });
  return { status: result.status ?? 1, output: isCaptured ? `${result.stdout}${result.stderr}` : "" };
}

/**
 * The ESLint arguments for a run: the keyed cache, content-hashed so a checkout that touches every mtime still hits it.
 * @param run the lint run whose arguments these are
 * @param key the cache key that names the cache location
 * @param limit the bytes the command may use, or null for no limit: under one, ESLint lints in one process, because a cold lint of the whole tree held 6.4 GB with its own choice of workers and 1.7 GB with none (HEY-416)
 */
export function eslintArguments(run: LintRun, key: string, limit: number | null = memoryLimit()): string[] {
  return [run.eslintEntry, "--cache", "--cache-strategy", "content", "--cache-location", lintCacheFile(run.root, key),
    "--concurrency", limit === null && !run.isOneProcess ? "auto" : "off", "--no-warn-ignored", "--no-error-on-unmatched-pattern", ...(run.extraArgs ?? []), ...run.targets];
}

/**
 * Remove every cache directory under `node_modules/.cache/eslint` that is not `key`'s: its inputs changed, so nothing reads it again.
 * @param root the checkout whose cache directories are cleaned
 * @param key the cache key whose directory is kept
 */
export function removeStaleLintCaches(root: string, key: string): void {
  const cacheRoot = join(root, CACHE_ROOT);
  if (!existsSync(cacheRoot)) return;
  for (const entry of readdirSync(cacheRoot)) {
    if (entry !== key) rmSync(join(cacheRoot, entry), { recursive: true, force: true });
  }
}

/**
 * The key the cache directory is named by: a hash of `lintCacheInputs`.
 * @param root the checkout whose inputs are hashed
 */
export function lintCacheKey(root: string): string {
  const hash = createHash("sha256");
  for (const input of lintCacheInputs(root)) hash.update(`${input.length}:${input}\n`);
  return hash.digest("hex").slice(0, KEY_LENGTH);
}

/**
 * The text every input of the cache key contributes, in a fixed order. Exported so a test can show what the key is made of.
 * ESLint's cache cannot see a change to a plugin's code or to a rule's behaviour under an unchanged version and config, and a stale pass would hide a lint error.
 * @param root the checkout whose inputs are read
 */
export function lintCacheInputs(root: string): string[] {
  const versions = declaredPackages(root).filter((name) => KEYED_PACKAGE.test(name)).toSorted(compareCodeUnits).map((name) => `${name}@${installedVersion(root, name)}`);
  const files = CONFIG_INPUTS.map((path) => `${path}\n${readTextOrMissing(join(root, path))}`);
  return [...files, ...versions];
}

/** The installed version of `name` under `root`'s `node_modules`, or `<missing>`. */
function installedVersion(root: string, name: string): string {
  try {
    return (JSON.parse(readTextOrMissing(join(root, "node_modules", name, "package.json"))) as InstalledManifest).version ?? "<no version>";
  } catch {
    return "<unreadable>";
  }
}

/**
 * The name of every dependency the manifest declares, of either kind.
 * @param root the checkout whose manifest is read
 */
function declaredPackages(root: string): string[] {
  const manifestPath = join(root, "package.json");
  if (!existsSync(manifestPath)) return [];
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as DeclaredManifest;
  return [...Object.keys(manifest.dependencies ?? {}), ...Object.keys(manifest.devDependencies ?? {})];
}
