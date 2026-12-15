/**
 * Whether a worktree's gitignored `runs/` records forbid removing it. Moved out of `prune-worktrees.ts` (HEY-80), which re-exports these names, because
 * `row-claim.ts` reads them and that file also reaches ticket mode.
 *
 * @module
 */
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

type RecordsVerdict = { refused: false, listed: number; } | { refused: true, reason: string; };

type Listing = { files: string[]; } | { reason: string; };

type Comparison = { worktreePath: string; primaryPath: string; hash: (file: string) => string; };

/**
 * #1373: THE RECORDS A WORKTREE HOLDS THAT GIT CANNOT SEE, AND A COMPARISON THAT MUST NOT PASS ON NOTHING.
 *
 * `runs/` is gitignored, so `git status` reads a worktree full of board snapshots as CLEAN, and `git worktree
 * remove` -- WITHOUT `--force` -- deletes them with the directory. Reproduced on #1373 at `57cbddc4`: the prune
 * and `row-claim decline` each removed a fixture worktree holding three `runs/` files the primary did not
 * have, and the three were gone. The row's own instance was an operator's chain in which `cp` failed, both
 * `sha256sum` reads failed, and `"" = ""` authorised the delete of the only copies.
 *
 * So a worktree whose `runs/` holds files is removable only when EVERY file sits at the same relative path in
 * the primary checkout with the same sha256, and each way of passing on nothing refuses instead:
 *   - a hash that is EMPTY (a failed read, a missing file) never matches, not even another empty one;
 *   - a non-empty `runs/` that lists ZERO files is a failed listing, not "nothing to lose";
 *   - no primary to compare against is a refusal, not a pass;
 *   - every listed file must verify, or the refusal names the ones that did not.
 * A worktree with no `runs/` files is untouched by all of this and removed exactly as before.
 */
export const RECORDS_DIR = "runs";

/**
 * #1373: whether `worktreePath`'s `runs/` records forbid removing it -- see `RECORDS_DIR`'s header.
 *
 * @param worktreePath the tree that would be removed
 * @param primaryPath the primary checkout, or null when git could not name it
 * @param deps what to read the records with
 * @param deps.hash the sha256 of one file
 * @param deps.list the record files under a root
 */
export function unverifiedRecords(worktreePath: string, primaryPath: string | null, { hash = sha256OfFile, list = listRecordFiles }: { hash?: (file: string) => string; list?: (root: string) => string[]; } = {}): RecordsVerdict {
  const listing = listedRecords(worktreePath, list);
  if ("reason" in listing) return { refused: true, reason: listing.reason };
  const listed = listing.files;
  if (listed.length === 0) return { refused: false, listed: 0 };
  if (primaryPath === null) return refusalWithoutPrimary(worktreePath, listed.length);
  return comparedWithPrimary(listed, { worktreePath, primaryPath, hash });
}

function refusalWithoutPrimary(worktreePath: string, count: number): RecordsVerdict {
  return { refused: true, reason: `${worktreePath} holds ${count} ${RECORDS_DIR}/ file(s) and no primary `
    + "checkout could be found to verify them against -- refusing to remove it" };
}

function comparedWithPrimary(listed: string[], { worktreePath, primaryPath, hash }: Comparison): RecordsVerdict {
  const failures: string[] = [];
  const unverified = listed.filter((file) => {
    const here = hashOrEmpty(hash, join(worktreePath, file), failures);
    const there = hashOrEmpty(hash, join(primaryPath, file), failures);
    return here === "" || there === "" || here !== there;
  });
  if (unverified.length === 0) return { refused: false, listed: listed.length };
  return { refused: true, reason: `${worktreePath} holds ${unverified.length} of ${listed.length} ${RECORDS_DIR}/ `
    + `file(s) not present, with a matching NON-EMPTY sha256, in the primary checkout ${primaryPath} -- refusing `
    + `to remove it: ${unverified.join(", ")}${failures.length > 0 ? `; unreadable: ${failures.join("; ")}` : ""}` };
}

/**
 * The file's sha256, hex. THROWS when it cannot be read.
 *
 * @param file the path whose bytes are hashed
 */
export function sha256OfFile(file: string): string {
  return createHash("sha256").update(readFileSync(file)).digest("hex");
}

/**
 * Every non-directory entry under `<root>/runs/`, as a path relative to `root`, sorted. `[]` when there is no
 * `runs/` -- which `unverifiedRecords` checks against the directory itself before believing it.
 *
 * @param root the checkout
 */
export function listRecordFiles(root: string): string[] {
  const dir = join(root, RECORDS_DIR);
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => !entry.isDirectory())
    .map((entry) => relative(root, join(entry.parentPath, entry.name)))
    .sort();
}

/**
 * A hash, or `""` for a file that is absent or unreadable, with the failure kept for the refusal to name.
 *
 * @param hash the sha256 of one file
 * @param file the file to hash
 * @param failures where an unreadable file is noted
 */
function hashOrEmpty(hash: (file: string) => string, file: string, failures: string[]): string {
  return existsSync(file) ? attemptedHash(hash, file, failures) : "";
}

function attemptedHash(hash: (file: string) => string, file: string, failures: string[]): string {
  try {
    return hash(file);
  } catch (error) {
    failures.push(`${file} (${(error as Error).message})`);
    return "";
  }
}

/**
 * The record files of the tree, or why the listing cannot be trusted.
 *
 * @param worktreePath the tree
 * @param list the record files under a root
 */
function listedRecords(worktreePath: string, list: (root: string) => string[]): Listing {
  const dir = join(worktreePath, RECORDS_DIR);
  const listing = attemptedListing(worktreePath, list);
  if ("reason" in listing) return listing;
  if (listing.files.length > 0 || !existsSync(dir) || readdirSync(dir).length === 0) return listing;
  return { reason: `${dir} is not empty but ZERO files were listed -- an empty listing of a non-empty directory `
    + `is a failed read, never "nothing to lose"; refusing to remove ${worktreePath}` };
}

function attemptedListing(worktreePath: string, list: (root: string) => string[]): Listing {
  try {
    return { files: list(worktreePath) };
  } catch (error) {
    return { reason: `${join(worktreePath, RECORDS_DIR)} could not be listed (${(error as Error).message}) -- refusing to remove ${worktreePath}` };
  }
}
