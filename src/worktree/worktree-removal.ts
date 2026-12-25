/**
 * Every remover of a worktree directory answers both questions here, so the removers cannot drift apart.
 */

import { readdirSync, readFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { homeProjectDeclaration } from "../project/project-config.ts";
import type { Tracker } from "../project/project-config.types.ts";
import { SESSION_PREFIX } from "../project/project-vocabulary.ts";
import { rows } from "../plugins/rows.ts";
import { defaultRemovalLog, type RemovalRecord, recordRemoval, REMOVAL_LOG_ENV, removalLogPath } from "./worktree-removal-log.ts";

export { defaultRemovalLog, type RemovalRecord, recordRemoval, REMOVAL_LOG_ENV, removalLogPath };

/** `git worktree` directories are named for the row, so `wt-2623` names #2623 even with no branch to read. */
const ROW_FROM_DIRECTORY = /^wt-(\d+)$/;

/** A keyed tracker's directory: `wt-agent-org-1216` is row 1216 of the tracker keyed `agent-org` (`claimNames`, `row-claim.ts`). */
const KEYED_DIRECTORY = /^wt-(.+)-\d+$/;

/** Sub-directories searched for worktrees inside a tree a remover deletes whole -- a scratchpad holds them one or two deep. */
const NESTED_DEPTH = 3;

/** One `gh` argument list in, its text out, throwing as the command fails: the removers' reads go through one of these. */
export type Gh = (args: string[]) => string;
/**
 * The code host's runner (A11-160, step 9: the process is the code host's now, and the prune unit spends its API pool through it as before). What `gh` printed on stderr is kept to the failure's message and is not let
 * through to this process's own, and a failure reads as it always did here: the command's first three words, its status, and what it said.
 * @param args the arguments of one `gh` command
 * @type {Gh}
 */
export const defaultGh: Gh = (args) => {
  try {
    return rows().runnerWith({ echo: false })(args);
  } catch (cause) {
    throw ghFailureOf(args, cause);
  }
};

function ghFailureOf(args: string[], cause: unknown): unknown {
  const failed = cause as { status?: number | null; stderr?: string };
  if (failed.status === undefined) return cause;
  return new Error(`gh ${args.slice(0, 3).join(" ")} exited ${failed.status}: ${(failed.stderr ?? "").trim()}`);
}

/**
 * #2782 DONE-WHEN 3: is this tree's row still CLAIMED? Refuses when any row it could belong to is open and carries a
 * `session:` label, or when a row could not be read -- "could not ask" is never "nobody holds it", the tristate every
 * remover here keeps. A tree naming no row is not refused here: it has no claim to read, and the owner-file and
 * merge checks each remover already runs are all there is to ask.
 * The row's label is the source of truth, since the `.a11y-owner` copy is the one a claim's re-creation can lose.
 *
 * Costs one `gh issue view` per row, and only for a tree every other check has already passed for removal.
 *
 * @param tree the object with `path`, `branch`
 * @param tree.path the string
 * @param tree.branch the string or literal
 * @param [deps] `except` is the session entitled to remove its own tree (a `decline`); `trackers` is the declaration's, read from the home project when not given
 * @param deps.gh the Gh
 * @param deps.except `except` is the session entitled to remove its own tree (a `decline`)
 * @param deps.trackers `trackers` is the declaration's, read from the home project when not given
 * @returns
 */
export function claimRefusal(tree: { path: string; branch?: string | null; }, { gh = defaultGh, except, trackers = homeProjectDeclaration().tracker }: { gh?: Gh; except?: string; trackers?: readonly Tracker[]; } = {}): { refused: false; } | { refused: true; reason: string; } {
  const candidates = rowCandidates(tree);
  if (candidates.length === 0) return { refused: false };
  const home = treeRepo(tree, trackers);
  if ("undetermined" in home) return { refused: true, reason: `${home.undetermined} -- refusing to remove a tree on an unanswered question (#1216)` };
  for (const row of candidates) {
    const refusal = rowRefusal({ tree, row, repo: home.repo, gh, except });
    if (refusal !== null) return refusal;
  }
  return { refused: false };
}

function rowRefusal({ tree, row, repo, gh, except }: Readonly<{ tree: { path: string; }; row: number; repo: string; gh: Gh; except?: string }>): { refused: true; reason: string; } | null {
  const read = readHolders({ row, repo, gh });
  if ("unreadable" in read) return { refused: true, reason: `${tree.path} names row #${row} and its claim could not be read (${read.unreadable}) -- refusing to remove a tree on an unanswered question (#2782)` };
  const others = read.held.filter((session) => session !== except);
  if (others.length === 0) return null;
  return { refused: true, reason: `${tree.path} belongs to row #${row}, which still carries ${others.map((s) => `${SESSION_PREFIX}${s}`).join(", ")} -- the row's claim, not the tree's owner file, says somebody is working here (#2782). Refusing to remove it` };
}

function readHolders({ row, repo, gh }: Readonly<{ row: number; repo: string; gh: Gh }>): { held: string[]; } | { unreadable: string; } {
  try {
    return { held: sessionsHolding(row, repo, gh) };
  } catch (cause) {
    return { unreadable: (cause as Error).message };
  }
}

/**
 * The `session:` claims on one row: `[]` when it is open and unclaimed or closed, else the sessions. Throws when the row
 * cannot be read -- the caller turns that into a refusal, never into "unclaimed".
 * @param row the row's number
 * @param repo the repository the row lives in
 * @param gh the runner that reads the row
 * @returns the names of the sessions holding it, without the prefix
 */
function sessionsHolding(row: number, repo: string, gh: Gh): string[] {
  const read = rows().rowStateAndLabelsOf({ repo, number: row, run: gh });
  if (read.state === "CLOSED") return [];
  return read.labels
    .filter((name: string) => name.startsWith(SESSION_PREFIX))
    .map((name: string) => name.slice(SESSION_PREFIX.length));
}

/**
 * The repository a tree's row lives in (#1216). A `wt-<key>-<n>` directory is row `<n>` of the tracker `<key>`; a `wt-<n>` directory,
 * or one that names no row this way, is the first tracker's (key `""`). A key no tracker declares is `undetermined`: the number
 * alone names a different row in every repository that has one, so reading the primary's would answer for the wrong row.
 * @param tree the tree whose row is read
 * @param tree.path the worktree's directory
 * @param trackers the declared trackers, each with its key and repository
 * @returns the repository, or why it is undetermined
 */
export function treeRepo(tree: { path: string; }, trackers: readonly Tracker[]): { repo: string; } | { undetermined: string; } {
  const key = KEYED_DIRECTORY.exec(basename(tree.path))?.[1];
  const tracker = trackers.find((t) => t.key === (key ?? ""));
  if (tracker !== undefined) return { repo: tracker.repo };
  return { undetermined: `${tree.path} names tracker \`${key}\`, which no tracker declares, so its row's repository could not be determined` };
}

/**
 * The rows a tree could belong to, read off its name and its branch: `agent/<slug>-<n>`, the older
 * `agent/<n>-<slug>`, and the directory `wt-<n>`. More than one is possible and any claimed one refuses.
 * @param tree the tree whose row numbers are read
 * @param tree.path the worktree's directory
 * @param tree.branch the branch it has checked out, if any
 * @returns the row numbers it could belong to
 */
export function rowCandidates({ path, branch }: { path: string; branch?: string | null; }): number[] {
  const name = (branch ?? "").replace(/^refs\/heads\//, "");
  const found = [/-(\d+)$/.exec(name)?.[1], /^agent\/(\d+)-/.exec(name)?.[1], ROW_FROM_DIRECTORY.exec(basename(path))?.[1]];
  return [...new Set(found.filter((n) => n !== undefined).map(Number))];
}

/**
 * #3850: have EVERY row this tree could belong to CLOSED? The question `claimRefusal` cannot answer, because it reads an open
 * row nobody claims and a closed row both as `refused: false`; a tree whose stamp outlived its claim is released only by the
 * second. A tree naming no row has nothing to read, so it is NOT closed -- absence of a row is never "the row finished".
 * Every candidate must be closed (a trailing number in a branch name need not be a row), and a row that cannot be read is not
 * closed: the tristate every remover here keeps.
 *
 * @param tree the object with `path`, `branch`
 * @param tree.path the string
 * @param tree.branch the string or literal
 * @param [deps]
 * @param deps.gh the Gh
 * @param deps.trackers the readonly list of Tracker
 * @returns
 */
export function rowsClosed(tree: { path: string; branch?: string | null; }, { gh = defaultGh, trackers = homeProjectDeclaration().tracker }: { gh?: Gh; trackers?: readonly Tracker[]; } = {}): { closed: true; } | { closed: false; reason: string; } {
  const candidates = rowCandidates(tree);
  if (candidates.length === 0) return { closed: false, reason: `${tree.path} names no row, so no closed row releases it (#3850)` };
  const home = treeRepo(tree, trackers);
  if ("undetermined" in home) return { closed: false, reason: `${home.undetermined} -- not treated as closed (#3850, #1216)` };
  for (const row of candidates) {
    const reason = rowCloseReason({ row, repo: home.repo, run: gh });
    if (reason !== null) return { closed: false, reason };
  }
  return { closed: true };
}

function rowCloseReason({ row, repo, run }: { row: number; repo: string; run: Gh; }): string | null {
  try {
    const state = rows().rowStateOf({ number: row, repo, run });
    return state !== "CLOSED" ? `row #${row} is ${String(state).toLowerCase()}, so the stamp is not stale (#3850)` : null;
  } catch (cause) {
    return `row #${row} could not be read (${(cause as Error).message}) -- not treated as closed (#3850)`;
  }
}

/**
 * Every directory at or under `dir` that IS a worktree (its `.git` is a file), for a remover that deletes a whole directory
 * and so can take worktrees with it: `prune-tmp.ts` removes scratchpads recursively.
 * @param dir the directory to search
 * @param depth how many levels below `dir` to search, `NESTED_DEPTH` by default
 * @returns the worktree directories found, `dir` included
 */
export function nestedWorktrees(dir: string, depth: number = NESTED_DEPTH): string[] {
  if (depth < 0) return [];
  const entries = entriesOf(dir);
  const here = entries.some((e) => e.name === ".git" && e.isFile()) ? [dir] : [];
  const below = entries.filter((e) => e.isDirectory() && e.name !== "node_modules" && e.name !== ".git")
    .flatMap((e) => nestedWorktrees(join(dir, e.name), depth - 1));
  return [...here, ...below];
}

function entriesOf(dir: string): import("node:fs").Dirent[] {
  try {
    return readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

/**
 * The branch a worktree has checked out, read from its gitdir's `HEAD` with no `git` spawn -- `null` when detached or unreadable. A tree whose gitdir cannot be read names no branch, and its `wt-<n>` directory name still names a row.
 * @param worktree the worktree's directory
 * @returns the branch name, or null
 */
export function worktreeBranch(worktree: string): string | null {
  try {
    return branchNamedByHead(worktree);
  } catch {
    return null;
  }
}

function branchNamedByHead(worktree: string): string | null {
  const pointer = /^gitdir: (.+)$/m.exec(readFileSync(join(worktree, ".git"), "utf8"));
  if (pointer === null) return null;
  const head = readFileSync(join(resolve(worktree, pointer[1].trim()), "HEAD"), "utf8");
  return /^ref: refs\/heads\/(.+)$/m.exec(head)?.[1] ?? null;
}
