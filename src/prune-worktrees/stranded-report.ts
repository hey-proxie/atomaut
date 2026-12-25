/**
 * The stranded-work report: the worktrees that hold uncommitted tracked changes, what their branches hold, and the text that prints them. It reports and never removes.
 */
import { isPrimaryWorktree } from "../lib/primary-worktree.ts";
import type { WorktreeEntry } from "../lib/worktree-git.types.ts";
import type { StrandedWorktree } from "./prune-types.ts";
import { folderIsGone } from "./gone-registrations.ts";
import { cliWorktreeGit } from "./worktree-git-cli.ts";
import type { WorktreeGit } from "./worktree-git.ts";

/**
 * THE SESSION PREFIXES THAT NO LONGER RUN -- #933.
 *
 * A branch prefix names the session that cut it, and a worktree whose prefix names a RETIRED session is the
 * case with nobody to ask: the work is stranded rather than in progress. Measured on this host 2026-09-12,
 * three of the seven worktrees holding uncommitted tracked work were `dispatcher`'s.
 *
 * A CONSTANT AND NOT A DERIVATION, deliberately. The org's shape is a decision, not a fact in the tree --
 * deriving it would mean asking GitHub which `session:` labels are in use, which makes a local report
 * depend on the network and on a tracker state that lags the decision. The reason lives here instead:
 * `dispatcher` and `lead` were retired when the org moved to five sessions (ceo, product-manager,
 * orchestrator, worker-capture, worker-judge); `agent/` is the live prefix every one of them uses.
 */
const RETIRED_BRANCH_PREFIXES = ["dispatcher/", "lead/"];

/**
 * `mergeStatus`'s three answers, preserved as three. `=== "merged"` is the shape that destroyed it:
 * `"unknown" === "merged"` is `false`, so a merge status nobody could read became "the answer is no".
 *
 * @param status the answer `mergeStatus` gave: merged, not-merged or unknown
 */
const mergedTristate = (status: string): boolean | "unknown" => (status === "unknown" ? "unknown" : status === "merged");

/**
 * The stranded-work report, with its EXAMINED COUNT in the first line -- #933.
 *
 * "6 of 81 worktrees" and "6" are different claims, and only the first can be wrong in a way a reader
 * notices: a sweep that walked nothing reports no stranded work, which is the cleanest possible output and
 * indistinguishable from a clean host. The count is the part that makes the zero mean something.
 *
 * @param report what `strandedWork` found
 * @param report.examined how many worktrees were looked at
 * @param report.stranded the worktrees holding uncommitted tracked changes
 * @param report.unreadable the paths of the worktrees that could not be read
 */
export function formatStranded({ examined, stranded, unreadable = [] }: ReturnType<typeof strandedWork>): string {
  const head = strandedHead(examined, stranded.length, unreadable);
  if (stranded.length === 0) return `${head}.`;
  const lines = [`${head} -- NOTHING HAS BEEN REMOVED, this section only reports:`];
  for (const worktree of stranded) lines.push(...strandedLines(worktree));
  return lines.join("\n");
}

function strandedHead(examined: number, strandedCount: number, unreadable: string[]): string {
  return `${examined} worktree(s) examined, ${strandedCount} carry uncommitted TRACKED changes`
    + (unreadable.length > 0 ? `, ${unreadable.length} COULD NOT BE READ (${unreadable.join(", ")})` : "")
    + " (untracked-only trees are not listed: macOS writes `.metadata_never_index` into every one)";
}

function strandedLines(worktree: StrandedWorktree): string[] {
  return [`  ${worktree.path}`,
    `    ${worktree.branch ?? "detached"} -- ${worktree.files} tracked file(s), +${worktree.insertions} -${worktree.deletions}; ${strandedPlaceOf(worktree)}`
      + (worktree.retiredSession ? "; BRANCH PREFIX NAMES A RETIRED SESSION -- nobody to ask" : "")];
}

function strandedPlaceOf(worktree: StrandedWorktree): string {
  return worktree.commitsAhead === "unknown" ? "detached, no branch to place"
    : worktree.commitsAhead === 0
      ? `its branch adds no commit origin/main lacks${worktree.onMain ? "" : " (and is not an ancestor of it)"}`
        + " -- the uncommitted change is ALL the work there is"
      : `its branch has ${worktree.commitsAhead} commit(s) origin/main lacks`
        + (worktree.onMain ? ", though its tip is an ancestor" : " -- an unfinished unit");
}

/**
 * Every worktree holding uncommitted tracked work, with what a reader needs to dispose of it.
 *
 * **It reports and never deletes.** `pruneWorktrees` already refuses a dirty worktree correctly; the gap
 * #933 names is that nobody hears the refusal, so this is a separate read over the same list.
 *
 * AND IT DOES NOT TOUCH `isWorkingTreeClean`, which is the tempting change and the wrong one: that
 * predicate decides REMOVAL, and narrowing it to tracked files would turn "refused, there are untracked
 * files here" into "removed". A narrowing that is right for a report is a deletion when it is wired to a
 * delete.
 *
 * A worktree that cannot be read is counted apart and never as clean, because it needs a different action than a stranded change. The commit count sits beside the merge flag, because a merged flag cannot tell work in progress from a leftover, and an unreadable status stays unknown rather than becoming not merged.
 * @param repoRoot the string
 * @param [deps]
 * @param deps.git what git says
 */
export function strandedWork(repoRoot: string, { git = cliWorktreeGit(repoRoot) }: { git?: WorktreeGit; } = {}): { examined: number; stranded: StrandedWorktree[]; unreadable: string[]; } {
  const linked = git.worktrees().filter((entry) => !isPrimaryWorktree(entry.path) && !folderIsGone(entry.path));
  const stranded: StrandedWorktree[] = [];
  const unreadable: string[] = [];
  for (const entry of linked) {
    const found = strandedEntry(entry, git);
    if (found === "unreadable") unreadable.push(entry.path);
    else if (found !== null) stranded.push(found);
  }
  return { examined: linked.length, stranded, unreadable };
}

function strandedEntry(entry: WorktreeEntry, git: WorktreeGit): StrandedWorktree | "unreadable" | null {
  const changes = trackedChanges(entry.path, { git });
  if (changes === "unknown") return "unreadable";
  if (changes.files === 0) return null;
  return strandedRecord({ entry, changes, git });
}

function strandedRecord({ entry, changes, git }: { entry: WorktreeEntry; changes: { files: number; insertions: number; deletions: number; }; git: WorktreeGit; }): StrandedWorktree {
  const { branch } = entry;
  return {
    path: entry.path,
    branch: entry.branch,
    ...changes,
    onMain: branch === null ? "unknown" : mergedTristate(git.branchMergeStatus(branch)),
    commitsAhead: entry.branch === null ? "unknown" : git.commitsAhead(entry.branch),
    retiredSession: branch !== null && RETIRED_BRANCH_PREFIXES.some((prefix) => branch.startsWith(prefix)),
  };
}

/**
 * The uncommitted work in one worktree, counted over MODIFIED TRACKED FILES ONLY.
 *
 * **This is the whole value of the report and it is a narrowing, not a filter of convenience.** Measured
 * on this host 2026-09-12: 58 worktrees, **38** with something uncommitted, **7** with modified tracked
 * files, and the other 31 carry `.metadata_never_index` and nothing else -- macOS Spotlight, in every
 * worktree, for ever. A report that names 38 is a report nobody reads, and the six entries that matter are
 * invisible inside it.
 *
 * `??` lines are EXCLUDED, which is the narrowing, and that is a real loss: a brand-new file nobody has
 * added is uncommitted work too. It is taken deliberately, because the noise is 100% untracked and the
 * signal would be buried. `git add -N` promotes such a file into this report, which is the documented way
 * to make it visible.
 *
 * The diff is taken against HEAD so staged and unstaged changes count together. An unreadable tree is unknown rather than zero, because a failed read and an empty tree are different reports.
 * @param worktreePath the string
 * @param [deps]
 * @param deps.git what git says
 */
export function trackedChanges(worktreePath: string, { git = cliWorktreeGit(worktreePath) }: { git?: WorktreeGit; } = {}): { files: number; insertions: number; deletions: number; } | "unknown" {
  const files = git.changedFileCount(worktreePath);
  if (files === "unknown") return "unknown";
  if (files === 0) return { files: 0, insertions: 0, deletions: 0 };
  const lines = git.lineChanges(worktreePath);
  return lines === "unknown" ? "unknown" : { files, ...lines };
}
