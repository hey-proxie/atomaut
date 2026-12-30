/**
 * module: the typecheck and lint caches a new worktree starts from, kept in the main clone (HEY-298)
 *
 * A new worktree's first check compiles and lints from nothing. A run that passed leaves its cache in the main clone's `node_modules/.cache/check-seed/`, and a run whose checkout lacks a cache
 * copies it from there. A WRONG SEED COSTS TIME, NEVER A WRONG ANSWER: tsc compares content hashes, and the ESLint cache uses the content strategy and is taken only for its own inputs' key.
 * The seed never stops a check: whatever cannot be read or written is one line, and the run goes on.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, sep } from "node:path";

import { sandboxGitEnvironment } from "../../src/lib/git-environment.ts";
import { lintCacheFile, lintCacheKey } from "../lint/lint-cache.ts";
import type { CacheAct, CommonDirectoryOf, Passed, Say, WarmCacheSeams } from "./warm-caches.types.ts";

/** Where `npm run typecheck` keeps its build info, from a checkout's root. */
export const TSC_CACHE = join("node_modules", ".cache", "tsc", "typecheck.tsbuildinfo");
const SEED_DIRECTORY = join("node_modules", ".cache", "check-seed");
const TSC_SEED = "typecheck.tsbuildinfo";
const LINT_SEED_PREFIX = "eslint-";
/** A lint seed is named by its key alone, so a half-written one, which ends in `.tmp`, is no seed. */
const LINT_SEED = /^eslint-[0-9a-f]+$/;
/** How many lint seeds are kept: a branch that changes a lint input publishes under a key of its own, and must not take the seed of the others with it. */
export const KEPT_LINT_SEEDS = 5;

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
  const seedFile = join(seedDirectory(root), TSC_SEED);
  if (!existsSync(target)) writeWhole(target, readFileSync(seedFile, "utf8"));
}

/** Copy the clone's ESLint cache of this checkout's key into the checkout at `root` when it has none, with its paths moved here. */
function seedLint(root: string): void {
  const key = lintCacheKey(root);
  const target = lintCacheFile(root, key);
  const seedFile = join(seedDirectory(root), `${LINT_SEED_PREFIX}${key}`);
  if (!existsSync(target)) writeWhole(target, movedTo(realpathSync(root), readFileSync(seedFile, "utf8")));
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

/** Publish the ESLint cache of the checkout at `root` under its key, led by the line that names the checkout whose absolute paths it holds. */
function publishLint(root: string): void {
  const key = lintCacheKey(root);
  const directory = seedDirectory(root);
  writeWhole(join(directory, `${LINT_SEED_PREFIX}${key}`), `${realpathSync(root)}\n${readFileSync(lintCacheFile(root, key), "utf8")}`);
  removeOldLintSeeds(directory);
}

/** Remove every lint seed in `directory` but the {@link KEPT_LINT_SEEDS} published last. */
function removeOldLintSeeds(directory: string): void {
  const writtenAt = (name: string): number => statSync(join(directory, name), { throwIfNoEntry: false })?.mtimeMs ?? 0;
  const seeds = readdirSync(directory).filter((name) => LINT_SEED.test(name)).toSorted((a, b) => writtenAt(b) - writtenAt(a));
  for (const old of seeds.slice(KEPT_LINT_SEEDS)) rmSync(join(directory, old), { force: true });
}

/** The cache in the lint `seed` with the publisher's root rewritten to `root` in every path it holds as a whole string. PURE. */
function movedTo(root: string, seed: string): string {
  const end = seed.indexOf("\n");
  return seed.slice(end + 1).replaceAll(quotedStart(seed.slice(0, end)), () => quotedStart(root));
}

/**
 * The folder as it is quoted at the start of a path in a cache: JSON of the folder and its separator, without the closing quote.
 * @param folder the folder, as a path
 */
const quotedStart = (folder: string): string => JSON.stringify(`${folder}${sep}`).slice(0, -1);

/** The git directory every checkout of `root`'s repository shares, or null when git cannot name it. */
export function gitCommonDirectory(root: string): string | null {
  const result = spawnSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: root, env: sandboxGitEnvironment(), encoding: "utf8" });
  return result.status === 0 ? result.stdout.trim() : null;
}

/** The answers this module asks for: a test swaps `commonDirectoryOf` for a stand-in. */
const seams: WarmCacheSeams = { commonDirectoryOf: gitCommonDirectory };

/**
 * A test's stand-in for {@link gitCommonDirectory}, so a unit test starts no program.
 * @param ask what git would answer for a checkout
 */
export function standInGitCommonDirectory(ask: CommonDirectoryOf): void {
  seams.commonDirectoryOf = ask;
}

/** The seed folder of the main clone that `root` is a checkout of. */
function seedDirectory(root: string): string {
  const common = seams.commonDirectoryOf(root) ?? "";
  if (basename(common) !== ".git") throw new Error("this checkout has no main clone");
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
function attempt(name: string, say: Say, act: CacheAct): void {
  try {
    act();
  } catch (error) {
    say(`check:changed: no ${name} cache seed: ${(error as Error).message.split("\n", 1)[0]}`);
  }
}
