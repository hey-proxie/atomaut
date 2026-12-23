/**
 * module: the typecheck and lint caches a new worktree starts from, kept in the main clone (HEY-298)
 *
 * A new worktree's first check compiles and lints from nothing. A run that passed leaves its cache in the main clone's `node_modules/.cache/check-seed/`, and a run whose checkout lacks a cache
 * copies it from there. A WRONG SEED COSTS TIME, NEVER A WRONG ANSWER: tsc compares content hashes, and the ESLint cache uses the content strategy and is taken only for its own inputs' key.
 * The seed never stops a check: whatever cannot be read or written is one line, and the run goes on.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, sep } from "node:path";
import { sandboxGitEnv } from "../src/lib/git-env.ts";
import { lintCacheFile, lintCacheKey } from "./lint-cache.ts";

/** Where `npm run typecheck` keeps its build info, from a checkout's root. */
export const TSC_CACHE = join("node_modules", ".cache", "tsc", "typecheck.tsbuildinfo");
const SEED_DIRECTORY = join("node_modules", ".cache", "check-seed");
const TSC_SEED = "typecheck.tsbuildinfo";
const LINT_SEED_PREFIX = "eslint-";

type Say = (line: string) => void;

/** What a run proved, which decides what it may publish. */
export interface Passed { typecheck: boolean; wholeTreeLint: boolean }

/**
 * Copy into the checkout at `root` each cache it lacks. A cache that is there is never replaced.
 * @param root the checkout about to be checked
 * @param say where a line goes
 */
export function seedCaches(root: string, say: Say = console.log): void {
  attempt("typecheck", say, () => seedTypecheck(root));
  attempt("lint", say, () => seedLint(root));
}

/** Copy the clone's build info into the checkout at `root` when it has none. */
function seedTypecheck(root: string): void {
  const target = join(root, TSC_CACHE);
  if (!existsSync(target)) writeWhole(target, readFileSync(join(seedDirectory(root), TSC_SEED), "utf8"));
}

/** Copy the clone's ESLint cache of this checkout's key into the checkout at `root` when it has none, with its paths moved here. */
function seedLint(root: string): void {
  const key = lintCacheKey(root);
  const target = lintCacheFile(root, key);
  if (!existsSync(target)) writeWhole(target, movedTo(realpathSync(root), readFileSync(join(seedDirectory(root), `${LINT_SEED_PREFIX}${key}`), "utf8")));
}

/**
 * Publish the caches of the checkout at `root` that its run `passed` vouches for.
 * @param root the checkout that was checked
 * @param passed which stages passed over what
 * @param say where a line goes
 */
export function publishCaches(root: string, passed: Passed, say: Say = console.log): void {
  if (passed.typecheck) {
    attempt("typecheck", say, () => writeWhole(join(seedDirectory(root), TSC_SEED), readFileSync(join(root, TSC_CACHE), "utf8")));
  }
  if (passed.wholeTreeLint) attempt("lint", say, () => publishLint(root));
}

/** Publish the ESLint cache of the checkout at `root` under its key, led by the line that names the checkout whose absolute paths it holds. The seed of any other key is removed. */
function publishLint(root: string): void {
  const key = lintCacheKey(root);
  const directory = seedDirectory(root);
  const name = `${LINT_SEED_PREFIX}${key}`;
  writeWhole(join(directory, name), `${realpathSync(root)}\n${readFileSync(lintCacheFile(root, key), "utf8")}`);
  for (const entry of readdirSync(directory)) {
    if (entry.startsWith(LINT_SEED_PREFIX) && entry !== name) rmSync(join(directory, entry), { force: true });
  }
}

/** The cache in the lint `seed` with the publisher's root rewritten to `root` in every path it holds as a whole string. PURE. */
function movedTo(root: string, seed: string): string {
  const end = seed.indexOf("\n");
  const quotedStart = (folder: string): string => JSON.stringify(`${folder}${sep}`).slice(0, -1);
  return seed.slice(end + 1).replaceAll(quotedStart(seed.slice(0, end)), () => quotedStart(root));
}

/** The seed folder of the main clone that `root` is a checkout of. */
function seedDirectory(root: string): string {
  const result = spawnSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: root, env: sandboxGitEnv(), encoding: "utf8" });
  const common = result.stdout?.trim() ?? "";
  if (result.status !== 0 || basename(common) !== ".git") throw new Error("this checkout has no main clone");
  return join(dirname(common), SEED_DIRECTORY);
}

/** Write `text` to `file` under a temporary name and rename it, so a reader never sees half a file. */
function writeWhole(file: string, text: string): void {
  mkdirSync(dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(temporary, text);
  renameSync(temporary, file);
}

/** Run `act` for the `name` cache, and `say` in one line why it could not be done. */
function attempt(name: string, say: Say, act: () => void): void {
  try {
    act();
  } catch (cause) {
    say(`check:changed: no ${name} cache seed: ${(cause as Error).message.split("\n")[0]}`);
  }
}
