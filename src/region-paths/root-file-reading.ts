/**
 * The files at the root of the repository, read from `origin/main` (or `HEAD` when that cannot answer) with the ref that answered, and the tree a Region is read against by default.
 */
import { execFileSync } from "node:child_process";
import { HOME_CHECKOUT, TICKET_ONLY_CHECKOUT } from "../project/project-config.ts";
import { sandboxGitEnv as sandboxGitEnvironment } from "../lib/git-env.ts";
import type { RefReading, RootFileReading, RootFilesOptions, RootListing, RootReaders, RootRef } from "./root-file-reading.types.ts";
import { recordedListing } from "./recorded-listings.ts";


/** The tree a region is read against by default: the project's checkout, or the worker's own tree when the host declares no project (`isTicketOnlyHost`). */
export const defaultTree = (): string => (HOME_CHECKOUT === TICKET_ONLY_CHECKOUT ? process.cwd() : HOME_CHECKOUT);

const gitRootListing: RootListing = (repository, ref) =>
  recordedListing(repository, ["ls-tree", ref, "--"]) ?? execFileSync("git", ["ls-tree", ref, "--"], { cwd: repository, env: sandboxGitEnvironment(), encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
const rootReaders: RootReaders = { listing: gitRootListing, reading: null };

/**
 * A test's stand-in for the one `git ls-tree` this file runs, so a unit test starts no program. What was read before is forgotten.
 * @param list what `git ls-tree <ref> --` would print in `repo`; it throws where git would fail
 */
export function standInRootListing(list: RootListing): void {
  rootReaders.listing = list;
  rootReaders.reading = null;
}

/**
 * The files the repository has at its root, AND WHICH REF ANSWERED -- #995.
 *
 * `origin/main` rather than the working tree: a Region declares a file of THIS project, and an untracked
 * scratch file beside the checkout is not one. It falls back to `HEAD` (a clone with no `origin/main` ref,
 * which a fresh worktree can be mid-fetch), then to nothing.
 *
 * ## Why it returns the SOURCE and not just the files
 *
 * It used to return a bare `Set`, so **a fallback read, a failed read and a successful read of a tree with
 * no root files were the same value.** A caller could not tell "this repository has no root-level files"
 * -- which cannot happen here; there are eleven -- from "I could not ask." The empty answer then silently
 * declared that no Region names a root-level file, which is the exact state #975 had just fixed the parser
 * to avoid. A guard that skips quietly is indistinguishable from one that never ran, and this repository
 * has recorded that shape four times.
 *
 * `source` is `null` only when NOTHING answered. A caller that needs to know can ask; `declaredRegionFiles`
 * does not, because its own contract is unchanged either way -- but the fact now exists to be asserted, and
 * `region-paths.test.ts` asserts it.
 *
 * ## Why a FAILED reading is not memoised
 *
 * The memo was on the value, and `new Set()` is truthy -- so one failed read poisoned the process: every
 * later call returned the cached empty set without retrying, and every root file stayed undeclarable for
 * the life of that process. A worktree read mid-fetch, or a `git` that failed once, was permanent. Only a
 * reading with a source is cached now; a failure is re-asked next call.
 *
 * ## Why a SUCCESSFUL reading is still memoised
 *
 * Measured on this checkout: `git ls-tree origin/main --` costs **25.1 ms** per call (20 calls). A claim
 * check reads several rows' Regions, and `row-reachability` reads every open row's -- 67 of them tonight,
 * which is 1.7 s of git for an answer that cannot change while the process runs, since the ref is
 * `origin/main` and not the working tree. A tree that gains a root file mid-process is a test writing a
 * fixture, which is why the reading is exported: a test passes its own `rootFiles` rather than fighting a
 * memo, and `declaredRegionFiles` has taken that option since #975.
 * `repoRoot` exists so the failure path can be DRIVEN rather than stubbed: point it at a directory git
 * cannot answer about and the reading really does come back with no source, through the same `execFileSync`
 * every other call uses. A stub would prove the branch is reachable, not that git's refusal reaches it.
 * A caller that names a root reads a different tree, so it neither fills nor reads the memo; a reading that nothing answered is not memoised either.
 * @param [options]
 * @param options.repoRoot `repoRoot` exists so the failure path can be DRIVEN rather than stubbed: point it at a directory git cannot answer about and the reading really does come back with no source, through the same `execFileSync` every other call uses.
 * @returns
 */
export function rootFilesOnMain({ repoRoot }: RootFilesOptions = {}): RootFileReading {
  if (repoRoot === undefined && rootReaders.reading) return rootReaders.reading;
  const repository = repoRoot ?? defaultTree();
  for (const ref of (["origin/main", "HEAD"] as const)) {
    const reading = refReading(repository, ref);
    if (reading !== null) return repoRoot === undefined ? (rootReaders.reading = reading) : reading;
  }
  return { files: new Set(), source: null };
}

/**
 * One ref's root files, or `null` when the ref cannot be read: an unreadable ref is "cannot say", and the next one may answer.
 * @param repository the repository to read
 * @param ref the ref to read
 */
function refReading(repository: string, ref: RootRef): RefReading | null {
  try {
    return rootFilesFromListing(rootReaders.listing(repository, ref), ref);
  } catch (error) {
    void error;
    return null;
  }
}

function rootFilesFromListing(listing: string, ref: RootRef): RefReading | null {
  const names = listing.split("\n").filter((line) => line.includes(" blob ")).map((line) => line.slice(line.indexOf("\t") + 1).trim()).filter(Boolean);
  return names.length === 0 ? null : { files: new Set(names), source: ref };
}
