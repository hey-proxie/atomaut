/**
 * What a worktree is measured as, and the verdict on it: its merge state, its working tree and its activity, read into the bucket it lands in, and whether its commits reached main under other hashes.
 */
import { cleanliness, detachedMergeStatus, mergeStatus, type WorktreeEntry } from "../lib/worktree-git.ts";
import { recentGitActivity } from "./git-activity.ts";
import { defaultRun } from "../lib/worktree-git.ts";
import type { WorktreeAssessment } from "./prune-types.ts";

/**
/**
 * #671/#696: THIS FUNCTION USED TO EXIST AND IT ASKED THE WRONG QUESTION.
 *
 * ```js
 * export function isStandingBranch(branch) { return !branch.startsWith("agent/"); }
 * ```
 *
 * It exempted 42 of 103 worktrees on the live host because their branch was `pm/`, `lead/`, `ceo/` or
 * `dispatcher/` rather than `agent/` -- a ROLE tree, "never a prune candidate at all, regardless of merge
 * or clean state." The trouble is that **merged-and-clean is not a property of a name.** A `pm/` worktree
 * whose branch landed a week ago and whose tree is spotless is exactly as removable as an `agent/` one,
 * and the evidence is that their owner removed nine of them by hand the same morning -- every one merged
 * and clean -- because the tool would not.
 *
 * `classify` below now asks only about STATE: merged into `origin/main`, clean, not recently active, not
 * the primary. There is no name clause and no prefix clause left in this file, and the STANDING bucket
 * is gone with them.
 *
 * WHAT REPLACES IT IS NOT NOTHING. A role tree is usually somebody's CURRENT WORKING DIRECTORY, which is
 * the real hazard, and a prefix never measured that either -- it protected a finished `lead/` tree and
 * left a live `agent/` one exposed. The three things that actually protect a tree somebody is standing
 * in are the ACTIVE window (#220: git activity inside the last N minutes), the announce-one-cycle rule,
 * and `--apply` being explicit (#669). All three key on what is happening rather than on what it is
 * called.
 */

/**
 * #2020: A TREE A SESSION STILL HOLDS, WHICH MERGED+CLEAN+INACTIVE CANNOT SEE.
 *
 * A claim (`row-claim.ts`) makes a worktree and stamps it (`.a11y-owner`, #1128) BEFORE any work
 * happens in it. Until that session's first commit, the tree's HEAD is still a commit on `origin/main`,
 * so `merge-base --is-ancestor` answers MERGED, `git status` answers CLEAN once the ignored entries are
 * discounted, and the only thing left is the activity window -- which times a COMMAND, while a claim is
 * measured in hours. That is not a hypothetical: the two trees the 2026-09-22 dry run named ACTIVE were
 * the role trees of two running sessions, and the ten minutes was luck.
 *
 * THE FACT THAT SEPARATES A HELD TREE FROM A FINISHED ONE IS WHETHER IT HAS DELIVERED ANYTHING, and both
 * halves are on disk, so THIS CHECK spends no API budget (#1950 ruled the prune unit gh-free on that ground; #2782 later added
 * ONE `gh issue view` per otherwise-removable tree in `claimThenRemove`, after the wt-2623 incident showed that this check reads
 * only the COPY of a claim -- see that function and `worktree-prune.service.in`):
 *   - it is STAMPED -- some session said this tree is theirs;
 *   - and its HEAD is a commit on `origin/main`'s OWN FIRST-PARENT LINE, so the branch has produced no
 *     commit of its own. A branch whose work landed is reached by main only THROUGH the merge that
 *     brought it, which makes its tip a second parent and never a point on that line.
 *
 * `commitsNotOnMain` cannot tell these apart and that is why it is not used here: a branch that never
 * committed and a branch whose commits merged both read 0 ahead. First-parent membership is the question
 * that separates "main already contained this commit" from "main had to merge this commit".
 *
 * WHAT THIS DOES NOT PROTECT, said plainly rather than left to be discovered:
 *   - an UNSTAMPED tree, which is every tree made before #1128 and any made without the stamp. Measured
 *     here 2026-09-22: 6 of the 97 merged linked worktrees, one of them a live session's role tree.
 *     `worktree-owner.ts` refuses to invent a stamp for a tree whose owner nobody recorded, and
 *     inventing one here would name whoever ran the prune; the remedy is `pnpm run worktree:stamp`.
 *   - a stamped tree whose owner finished and never released it, which is now refused for ever. That is
 *     the cost, and it is bounded by measurement rather than by hope: on this host 8 of 129 linked trees
 *     are held, 83 of the 91 stamped-and-merged ones still remove. This is not "stop pruning" wearing a
 *     better name, which is the failure the row's own Done-when guards against.
 *   - a repository that merges by FAST-FORWARD or rebase, where a delivered branch's own commits DO land
 *     on the first-parent line, so a finished tree would read as held. The error is a leaked directory
 *     rather than a deleted one, which is the direction this file chooses everywhere else. Every PR here
 *     merges as a merge commit.
 *
 * WIDENING `ACTIVITY_WINDOW_MS` INSTEAD WAS REFUSED, and by the row rather than by preference: a window
 * wide enough for an overnight idle is wide enough to stop the prune doing anything, against a measured
 * leak of about 15 trees a day (#2000). This adds a fact; it does not blunt the clock.
 *
 * #2149: A STANDING TREE IS HELD ON WHAT IT IS, NOT ON WHERE ITS HEAD SITS. Everything above holds a tree
 * only until its own work merges, which is right for a tree made for ONE row and wrong for a tree a session
 * keeps across many: the minute its own commit landed it read `delivered` and sat ten quiet minutes from
 * `--apply`. Work landing is not the session finishing with the tree, and for a standing tree they are
 * weeks apart. THE GROUND, STATED: a tree with NO BRANCH OF ITS OWN -- a detached HEAD -- is a standing
 * checkout. `row-claim` makes every row tree with `-b agent/<slug>-<row>`, so a row tree always has a
 * branch whose delivery can mean "this row is done"; the role and policy trees (`role-*`, `wt-*-policy`,
 * `wt-*-rows`, measured 2026-09-24: all ten stamped, all detached) are moved between rows with
 * `git checkout --detach`, so they have no branch and nothing whose merge could finish them. Detachment is
 * read from git and does not move when a commit merges, which is the property the position test lacked.
 *
 * WHAT THIS COSTS, and what it does not: a row tree its owner detached after delivering is now refused
 * whatever its position (on main's line it already was) -- a leaked directory, the direction this file
 * chooses everywhere. A row tree that stays on its branch still removes once delivered, and that is
 * deliberate rather than a gap: it is disposable, and this row asks for a better question, not a longer
 * timer. An UNSTAMPED standing tree is still unprotected, for the reason given above.
 */

/**
 * The four facts `classify` needs about one non-primary worktree entry.
 *
 * `contentMerged` is only computed when `merge` is `"not-merged"` (a real, resolved "no") -- `git cherry`
 * is meaningless for a detached, already-merged, or UNKNOWN-status worktree, and skipping it there is not
 * an optimisation, it is avoiding a question that does not apply, or that the first question already
 * failed to answer.
 *
 * `recentlyActive` (#220) is only computed when `merge === "merged"` and `workingTreeClean` -- the ONLY
 * case where its answer changes the verdict (`classify` never reads it otherwise). Defaults to `false`
 * (never "unknown") when skipped, so a dirty or cherry-picked entry is never misread as inconclusive over
 * a question that does not apply to it.
 *
 * `ignoreAuthority` (#2012) is the checkout whose ignore rules decide whether an untracked path is work
 * -- the primary, so a tree pinned at a commit predating an ignore-rule fix is not refused for ever over
 * a rule `main` has had since. `null` restores the pre-#2012 reading exactly.
 *
 * A branch that reads merged can still have an unmerged working tree, so the working tree is always asked, never skipped on a clean merge status.
 * A detached tree is asked about its commit, because merge-base needs a commit and no branch name.
 *
 * @param repoRoot the repository whose branches are compared with origin/main
 * @param entry the worktree to assess
 * @param deps the git runner and the clock
 * @param deps.run the git runner
 * @param deps.now the time activity is measured back from
 * @param deps.ignoreAuthority the primary checkout whose ignore rules decide what is work
 */
export function assessWorktree(repoRoot: string, entry: WorktreeEntry, { run, now, ignoreAuthority = null }: { run: typeof defaultRun; now: number; ignoreAuthority?: string | null; }): Pick<WorktreeAssessment, "merge" | "workingTreeClean" | "contentMerged" | "recentlyActive" | "ignorable"> {
  const merge = entry.branch !== null
    ? mergeStatus(repoRoot, entry.branch, { run })
    : detachedMergeStatus(entry.path, { run });
  const { clean: workingTreeClean, ignorable } = cleanliness(entry.path, { run, ignoreAuthority });
  const contentMerged = entry.branch !== null && merge === "not-merged"
    && isContentMerged(repoRoot, entry.branch, { run });
  const recentlyActive = merge === "merged" && workingTreeClean === true
    ? recentGitActivity(entry.path, { run, now })
    : false;
  return { merge, workingTreeClean, contentMerged, recentlyActive, ignorable };
}

/**
 * Whether every commit `branch` carries beyond its merge-base with `origin/main` has an EQUIVALENT patch
 * already on `origin/main` -- a cherry-pick, not a merge, so `isMergedIntoMain`'s ancestor check reads
 * NOT merged forever even though nothing on the branch is actually missing from history.
 *
 * `git cherry origin/main <branch>` prefixes each commit `-` (patch-id already upstream) or `+` (genuinely
 * new). Only called when `isMergedIntoMain` has already said false, so an EMPTY result here (no commits
 * ahead at all) would itself be a contradiction -- treated as "not content-merged" rather than guessed at,
 * since that shape means something is wrong with the two checks agreeing, not that the branch is clean. An unanswered question is never content-merged.
 *
 * @param repoRoot the string
 * @param branch the string
 * @param [deps]
 * @param deps.run the run
 */
export function isContentMerged(repoRoot: string, branch: string, { run = defaultRun }: { run?: typeof defaultRun; } = {}): boolean {
  const out = cherryOf(repoRoot, branch, run);
  if (out === null) return false;
  const lines = out.split("\n").filter((line) => line.trim() !== "");
  if (lines.length === 0) return false;
  return lines.every((line) => line.startsWith("-"));
}

/**
 * Pure: given what is already known about a worktree, which of the FIVE populations is it in?
 *
 * ORDER MATTERS, and the two clauses that used to come first are gone (#671, #696): a detached worktree
 * was refused before anything was measured, and a non-`agent/*` branch was refused unconditionally after
 * it. Both asked about a NAME. What is left asks only about state, and `"unknown"` on ANY of `merge`, `workingTreeClean` or `recentlyActive` is
 * checked before "remove" becomes reachable at all -- INCONCLUSIVE, never silently folded into "not
 * merged" or "dirty". That collapse is a real, measured incident, not a hypothetical: a manual prune
 * script's own `[ "$(git rev-list --count origin/main..branch 2>/dev/null)" != 0 ]` compares an EMPTY
 * result (the count errored) against `0` as unequal, treating "could not tell" as "definitely not merged"
 * -- the same shape this project has paid for repeatedly elsewhere, here inside the very tool meant to
 * enforce hygiene. Only past all three does "cherry-picked" get checked, before the general "dirty"
 * fallback, so a content-identical branch is never lumped in with real, uncaptured work.
 *
 * `recentlyActive` is checked LAST, after merge+clean would otherwise say "remove" -- #220: a tree that is
 * merged and clean but shows GIT ACTIVITY inside the window (see `recentGitActivity`'s own header) is
 * ACTIVE, not removed, because "clean" can mean "finished" or "mid-stash", and only recency tells them
 * apart.
 *
 * IT NO LONGER TAKES `branch` AT ALL, and that is the change stated as plainly as it can be. Two clauses
 * used to read a name -- `if (branch === null) return "dirty"` and `if (isStandingBranch(branch))` -- and
 * between them they decided 54 of 103 worktrees on the live host without consulting a single fact about
 * what those trees contained. Every input to this verdict is now a measurement.
 *
 * Dirty is the fallback, because removing uncommitted work cannot be undone unless its work is a ref.
 * A cherry-picked branch is left for a human, because it reads as not merged while its content is already on main.
 *
 * @param given the facts about the worktree
 * @param given.merge whether its branch, or its commit when it has none, is merged into origin/main
 * @param given.workingTreeClean whether it has no uncommitted work
 * @param given.contentMerged whether its commits are on main under other hashes
 * @param given.recentlyActive whether git was active in it inside the window
 */
export function classify({ merge, workingTreeClean, contentMerged, recentlyActive }: Pick<WorktreeAssessment, "merge" | "workingTreeClean" | "contentMerged" | "recentlyActive">): "remove" | "dirty" | "cherry-picked" | "inconclusive" | "active" {
  if (merge === "unknown" || workingTreeClean === "unknown" || recentlyActive === "unknown") return "inconclusive";
  if (merge === "merged" && workingTreeClean) return recentlyActive ? "active" : "remove";
  if (merge === "not-merged" && contentMerged) return "cherry-picked";
  return "dirty";
}

function cherryOf(repoRoot: string, branch: string, run: typeof defaultRun): string | null {
  try {
    return run("git", ["cherry", "origin/main", branch], { cwd: repoRoot });
  } catch {
    return null;
  }
}
