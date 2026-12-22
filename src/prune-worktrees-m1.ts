/**
 * Split out of `src/prune-worktrees.ts` so every part stays within 500 lines (max-lines burndown, module 17 declarations).,Moved: ACTIVITY_WINDOW_MS, RETIRED_BRANCH_PREFIXES, StrandedWorktree, clearIgnorable, commitsNotOnMain, defaultRun, deliveredOwnCommit, formatStranded, hasOwnBranch, heldByOwner, isContentMerged, mainLineCommits, mergedTristate, recentGitActivity, strandedWork, trackedChanges, trackedStatus. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { execFileSync } from "node:child_process";
import { statSync } from "node:fs";
import { join } from "node:path";
import { sandboxGitEnv } from "./lib/git-env.ts";
import { isPrimaryWorktree } from "./lib/primary-worktree.ts";
import { ignoredByAuthority, mergeStatus, parseWorktreeList } from "./lib/worktree-git.ts";
import { worktreeOwner } from "./worktree-owner.ts";

// @ts-check
// command: remove fully-merged, clean linked worktrees, and name every other one as dirty
// WORKTREE LIFECYCLE, AS A COMMAND -- not a discipline somebody has to remember.
//
// The rule ("prune after every merge") existed as prose from 2026-09-06, `dispatcher` pruned 28 stale
// trees by hand, and 36 remained the next day: 4.4 GB, 38 real `node_modules` directories. A rule
// maintained by hand is a rule that lapses.
//
// FIVE POPULATIONS, and conflating them is the whole risk in this file:
//   - LIST every worktree whose HEAD is merged into origin/main -- by branch where there is one, and
//     by the commit itself where there is not (#696); a detached HEAD answers `merge-base
//     --is-ancestor` exactly as well as a named branch does (a "gone" branch -- deleted outright --
//     is the same population read a different way: nothing to lose either way).
//   - REMOVE the ones that are also CLEAN -- no uncommitted changes, no commits origin/main does not have.
//   - NAME the DIRTY ones, with their branch, and remove NOTHING from that set.
//   - NAME (never remove) the CHERRY-PICKED ones -- added after `dispatcher`'s own manual pass measured
//     them as real, not hypothetical (25 removed, 3.4 GB freed, 4 refused, one genuine near-miss):
//       CHERRY-PICKED: `merge-base --is-ancestor` says NOT merged forever for a branch whose commits were
//       cherry-picked onto main rather than merged -- same CONTENT, different SHAs, ahead by that reading
//       for as long as the branch exists (measured: `agent/same-document-resolved-url`, 10 "ahead", every
//       commit's content already on main). Reported as its own state and left for a human, never folded
//       into "dirty" (which reads as real, uncaptured work) or auto-removed (which would be right most of
//       the time and catastrophic the one time a cherry-pick left something behind it did not carry).
//       INCONCLUSIVE: merge or clean status could not be DETERMINED at all -- `origin/main` missing, a
//       corrupt ref, an unreadable working tree. A dispatcher's own manual pass had exactly this bug:
//       `[ "$(git rev-list --count origin/main..branch 2>/dev/null)" != 0 ]` reads an EMPTY (errored)
//       result the same as a real nonzero count, silently treating "could not tell" as "not merged".
//       Reported and left for a human -- never folded into "not merged" or "dirty" by a default that only
//       looks safe.
//
// A dirty worktree holds uncommitted work, which is exactly the case where deletion is unrecoverable --
// this project has one recorded near-miss already (`git checkout main` refused in the primary over
// sixteen uncommitted lines; a forcing flag would have taken them silently). A prune that removes a dirty
// tree is worse than no prune at all, because this runs unattended after every merge. **A branch that
// reads MERGED can still have an unmerged working tree** -- measured directly (`a11y-wt-realpage`: 0
// commits ahead of main, 5 modified files, 2 untracked) -- which is why `isWorkingTreeClean` is asked
// unconditionally and never short-circuited by a clean merge status.
//
// #4620 (incident #3846), THE ONE RULING THAT NARROWS THE PARAGRAPH ABOVE: a DIRTY tree is removable once its work is a REF
// this tool can name and read back. Deleting another session's uncommitted work stays refused; deleting a directory whose work
// is a branch (`git worktree remove` never deletes the branch) or a `refs/salvage/*` commit is not "deleting work". Two cases
// only, both behind `removeByRef` (the RUN's policy, set by `main()` like the removal limit) and behind every refusal a merged
// tree meets (ACTIVE, HELD, `runs/`, the row's claim): a tracked-clean tree whose HEAD reads back as its branch ref, and a tree
// with tracked edits, SALVAGED first (`git stash create`, so an untracked `node_modules` pile is not swept in, then
// `update-ref refs/salvage/...` and a read-back). Whatever cannot be read back stays DIRTY and says why. Never `--force`.
//
// NEVER TOUCHES THE PRIMARY CHECKOUT -- the fleet-driving tree. Identified structurally, not by path or
// list position: the primary's `.git` is a real DIRECTORY; every linked worktree's `.git` is a text file
// (`gitdir: <path>`) pointing into the primary's `.git/worktrees/<name>`. That is git's own mechanism for
// telling the two apart, not a guess about naming conventions or where this checkout happens to live.
//
// `git worktree remove` WITHOUT `--force` IS ITSELF A GUARD, not merely this file's own check restated --
// measured: it refused three trees on its own in the manual pass. Never pass `--force`; a dirty tree this
// file's own classification somehow missed is exactly the case that guard exists to catch anyway.
//
// #220: "CLEAN" IS NOT "FINISHED". `worker-capture` ran `git stash -u` to switch branches, which makes a
// working tree momentarily clean -- a real prune ran inside that window and deleted the directory out from
// under them mid-command. Nothing was lost only because a stash lives in the repository's COMMON git dir,
// not the worktree; an uncommitted (never-stashed) edit would have gone with it.
//
// So "remove" now also requires the worktree to show NO RECENT GIT ACTIVITY -- the mtime of its own
// PRIVATE gitdir (`.git/worktrees/<name>/{index,HEAD,logs/HEAD}`, resolved via `git rev-parse
// --absolute-git-dir`, never guessed from the path) must be older than `ACTIVITY_WINDOW_MS`. Measured
// directly (see the test file): `git stash -u` and `git add` both touch `index`'s mtime; a plain `git
// status` on an already-modified-but-unstaged file does not. That is this signal's NAMED failure mode --
// a session editing files through a non-git tool, with no `git add`/`stash`/`commit`/`checkout` in the
// window, is invisible to it and could still be pruned. Chosen anyway as the cheapest of the three
// candidates the row named (mtime / a lock file / an open PR): it directly covers the incident that
// happened (mid-stash), needs no new file for every session to write and clean up (a lock file's own
// failure mode -- a crashed session's lock never clears), and does not require a PR to exist yet (the
// incident happened before one did). A genuinely abandoned tree still gets removed once the window
// passes, which is `ACCEPTANCE step 3`'s own requirement -- this narrows the remove window, it does not
// disable it.
//
// #2020: THE WINDOW TIMES A COMMAND, AND A CLAIM IS NOT A COMMAND. An org session is IDLE BETWEEN WAKES
// by design -- woken by the gate, it works, and then waits hours. Ten minutes does not span that, and the
// unit fires hourly, so a tree somebody still holds gets eight attempts a night. Measured on this host
// 2026-09-22 from the tool's own dry run: `wt-capture-policy` and `wt-tooling-rows` -- the live role trees
// of two running sessions -- were merged, clean, and inside the window by luck alone; nothing else stood
// between them and removal. `heldByOwner` below adds the fact the window cannot carry: whether the tree
// has DELIVERED anything yet. It is not a wider window (see that predicate's header for why widening was
// refused) and it does not touch the window at all.
export const ACTIVITY_WINDOW_MS = 10 * 60 * 1000; // 10 minutes: survives a stash-then-checkout gap; still sweeps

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

export type StrandedWorktree = { path: string, branch: string | null, files: number, insertions: number, deletions: number, onMain: boolean | "unknown", commitsAhead: number | "unknown", retiredSession: boolean };

/**
 * The stranded-work report, with its EXAMINED COUNT in the first line -- #933.
 *
 * "6 of 81 worktrees" and "6" are different claims, and only the first can be wrong in a way a reader
 * notices: a sweep that walked nothing reports no stranded work, which is the cleanest possible output and
 * indistinguishable from a clean host. The count is the part that makes the zero mean something.
 * @returns
 */
export function formatStranded({ examined, stranded, unreadable = [] }: ReturnType<typeof strandedWork>): string {
  const head = `${examined} worktree(s) examined, ${stranded.length} carry uncommitted TRACKED changes`
    + (unreadable.length > 0 ? `, ${unreadable.length} COULD NOT BE READ (${unreadable.join(", ")})` : "")
    + " (untracked-only trees are not listed: macOS writes `.metadata_never_index` into every one)";
  if (stranded.length === 0) return `${head}.`;
  const lines = [`${head} -- NOTHING HAS BEEN REMOVED, this section only reports:`];
  for (const worktree of stranded) {
    const where = worktree.commitsAhead === "unknown" ? "detached, no branch to place"
      : worktree.commitsAhead === 0
        ? `its branch adds no commit origin/main lacks${worktree.onMain ? "" : " (and is not an ancestor of it)"}`
          + " -- the uncommitted change is ALL the work there is"
        : `its branch has ${worktree.commitsAhead} commit(s) origin/main lacks`
          + (worktree.onMain ? ", though its tip is an ancestor" : " -- an unfinished unit");
    lines.push(`  ${worktree.path}`);
    lines.push(`    ${worktree.branch ?? "detached"} -- ${worktree.files} tracked file(s), +${worktree.insertions} -${worktree.deletions}; ${where}`
      + (worktree.retiredSession ? "; BRANCH PREFIX NAMES A RETIRED SESSION -- nobody to ask" : ""));
  }
  return lines.join("\n");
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
 * @param repoRoot the string
 * @param [deps]
 * @param deps.run the run
 * @returns
 */
export function strandedWork(repoRoot: string, { run = defaultRun }: { run?: typeof defaultRun; } = {}): { examined: number; stranded: StrandedWorktree[]; unreadable: string[]; } {
  const entries = parseWorktreeList(run("git", ["worktree", "list", "--porcelain"], { cwd: repoRoot }));
  const stranded: StrandedWorktree[] = [];
  const unreadable: string[] = [];
  // EXAMINED COUNTS WHAT WAS EXAMINED. `entries.length` included the primary checkout, which the loop
  // skips -- so the head line said 58 of a population of 57. worker-judge: the count was held as PRINTED
  // and never as COUNTING, and `entries.length + 99` was 0 red across all 37 tests.
  let examined = 0;
  for (const entry of entries) {
    if (isPrimaryWorktree(entry.path)) continue;
    examined += 1;
    const { branch } = entry;
    const changes = trackedChanges(entry.path, { run });
    // A WORKTREE WE COULD NOT READ IS NOT A CLEAN ONE. Dropping it silently would make the head line
    // ("N examined, M carry changes") true of a population quietly smaller than N -- the exact defect this
    // report exists to end, one level in. It is counted separately because it needs a different action:
    // a stranded change needs a disposition, an unreadable worktree needs looking at.
    if (changes === "unknown") { unreadable.push(entry.path); continue; }
    if (changes.files === 0) continue;
    stranded.push({
      path: entry.path,
      branch: entry.branch,
      ...changes,
      // COMMITS THE BRANCH HAS THAT `origin/main` LACKS, not merely "is it merged".
      //
      // The row asked for the boolean and the boolean is ambiguous in the commonest case, which I found by
      // running this against the live host: a branch cut from `main` minutes ago with uncommitted work in
      // it reads `merged`, identically to a branch whose commits landed a week ago. One is work in
      // progress and the other is a leftover, and calling the first a leftover is the report telling a
      // reader to discard a session's live working directory. The COUNT separates them and the boolean
      // cannot. A detached worktree has no branch to ask about, so both are `"unknown"`.
      // THE TRISTATE SURVIVES THE COMPARISON. `mergeStatus` returns "merged" | "not-merged" | "unknown",
      // and `=== "merged"` collapsed the last two into one `false` -- so a merge status nobody could read
      // rendered as "is not an ancestor of origin/main", a positive claim from an unanswerable question.
      // worker-judge, reviewing #1058, and it is `trackedChanges`'s own rule turned on me: "could not
      // ask" and "the answer is no" are different reports.
      onMain: branch === null ? "unknown" : mergedTristate(mergeStatus(repoRoot, branch, { run })),
      commitsAhead: entry.branch === null ? "unknown" : commitsNotOnMain(repoRoot, entry.branch, { run }),
      retiredSession: branch !== null && RETIRED_BRANCH_PREFIXES.some((prefix) => branch.startsWith(prefix)),
    });
  }
  return { examined, stranded, unreadable };
}

/**
 * `mergeStatus`'s three answers, preserved as three. `=== "merged"` is the shape that destroyed it:
 * `"unknown" === "merged"` is `false`, so a merge status nobody could read became "the answer is no".
 * @returns
 */
const mergedTristate = (status: string): boolean | "unknown" => (status === "unknown" ? "unknown" : status === "merged");

/**
 * How many commits `branch` has that `origin/main` does not. `"unknown"` when the question cannot be asked
 * -- never 0, because "no commits ahead" and "could not compare" are the two answers this repository has
 * most often conflated, and here they are the difference between "this is all the work there is" and
 * "I have no idea what this is".
 * @param repoRoot the string
 * @param branch the string
 * @param [deps]
 * @param deps.run the run
 * @returns
 */
export function commitsNotOnMain(repoRoot: string, branch: string, { run = defaultRun }: { run?: typeof defaultRun; } = {}): number | "unknown" {
  try {
    const count = Number(run("git", ["rev-list", "--count", `origin/main..${branch}`], { cwd: repoRoot }).trim());
    return Number.isInteger(count) ? count : "unknown";
  } catch {
    return "unknown";
  }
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
 * @param worktreePath the string
 * @param [deps]
 * @param deps.run the run
 * @returns
 */
export function trackedChanges(worktreePath: string, { run = defaultRun }: { run?: typeof defaultRun; } = {}): { files: number; insertions: number; deletions: number; } | "unknown" {
  try {
    const status = run("git", ["status", "--porcelain"], { cwd: worktreePath });
    const files = status.split("\n").filter((line) => line.trim() !== "" && !line.startsWith("??")).length;
    if (files === 0) return { files: 0, insertions: 0, deletions: 0 };
    // `HEAD` covers staged AND unstaged together: a worktree with everything staged is exactly the case
    // #933 found twice, and a bare `git diff` reports zero for it.
    const shortstat = run("git", ["diff", "--shortstat", "HEAD"], { cwd: worktreePath });
    const insertions = Number(/(\d+) insertion/.exec(shortstat)?.[1] ?? 0);
    const deletions = Number(/(\d+) deletion/.exec(shortstat)?.[1] ?? 0);
    return { files, insertions, deletions };
  } catch {
    return "unknown"; // never 0: "could not ask" and "nothing there" are different reports
  }
}

/**
 * Every commit on `origin/main`'s own first-parent line, as a Set -- the commits main HAS rather than the
 * commits main has MERGED. `null` when the walk could not be made at all, which `heldByOwner` treats as a
 * refusal for a stamped tree and never as "it has delivered": the tristate this file keeps everywhere.
 *
 * Asked ONCE per prune run rather than once per worktree, because it is the same answer for all of them.
 *
 * @param repoRoot the string
 * @param [deps]
 * @param deps.run the run
 * @returns
 */
export function mainLineCommits(repoRoot: string, { run = defaultRun }: { run?: typeof defaultRun; } = {}): Set<string> | null {
  try {
    const out = run("git", ["rev-list", "--first-parent", "origin/main"], { cwd: repoRoot });
    return new Set(out.split("\n").map((line) => line.trim()).filter((line) => line !== ""));
  } catch {
    return null; // could not ask -- never "yes, it delivered"
  }
}

/**
 * #2020: whether `worktreePath` is a tree a session still holds -- see the block header above.
 *
 * @param worktreePath the string
 * @param mainLine the Set or literal
 * @param [deps]
 * @param deps.run the run
 * @param deps.owner the owner
 * @returns
 */
export function heldByOwner(worktreePath: string, mainLine: Set<string> | null, { run = defaultRun, owner = worktreeOwner }: { run?: typeof defaultRun; owner?: typeof worktreeOwner; } = {}): { refused: false; } | { refused: true; reason: string; } {
  const who = owner(worktreePath);
  // UNSTAMPED IS "NOBODY SAID", NOT "NOBODY IS THERE" (#1128) -- and it is not a hold either. This gate
  // speaks only about trees whose owner is recorded; the honest gap is named in the header, not papered
  // over by treating an absent stamp as an owner.
  if (who === null) return { refused: false };
  // #2149 FIRST, because it does not depend on the answer below: a standing tree stays held after its
  // own work merges. An unanswered question refuses too -- the tristate this file keeps everywhere.
  const branched = hasOwnBranch(worktreePath, { run });
  if (branched !== true) {
    return { refused: true, reason: `${worktreePath} is stamped ${who} and ${branched === false
      ? "its HEAD is detached -- it has no branch of its own, so it is a STANDING checkout a session moves "
        + "between rows, and its work merging does not mean the session has finished with it (#2149)"
      : "whether it has a branch of its own could not be determined"}. Refusing to remove it` };
  }
  const delivered = deliveredOwnCommit(worktreePath, mainLine, { run });
  if (delivered === true) return { refused: false };
  if (delivered === "unknown") {
    return { refused: true, reason: `${worktreePath} is stamped ${who} and whether its branch has delivered a `
      + "commit of its own could not be determined -- refusing to remove a stamped tree on an unanswered "
      + "question, never guessing that it is finished" };
  }
  return { refused: true, reason: `${worktreePath} is stamped ${who} and its HEAD is a commit on origin/main's own `
    + "first-parent line -- the branch has delivered no commit of its own, so this is a tree a session "
    + "CLAIMED and has not finished with, not one whose work has landed. Refusing to remove it" };
}

/**
 * Whether this worktree's HEAD names a branch. A DETACHED HEAD is the mark of a standing tree (#2149): it
 * was never given a branch, so no merge can mean it is finished.
 *
 * `rev-parse --abbrev-ref HEAD` prints `HEAD` for a detached checkout and the branch name otherwise; a
 * failure is `"unknown"`, never `true` -- an unanswered question must not read as "a disposable row tree".
 *
 * @param worktreePath the string
 * @param [deps]
 * @param deps.run the run
 * @returns
 */
export function hasOwnBranch(worktreePath: string, { run = defaultRun }: { run?: typeof defaultRun; } = {}): boolean | "unknown" {
  try {
    const name = run("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd: worktreePath }).trim();
    return name === "" ? "unknown" : name !== "HEAD";
  } catch {
    return "unknown";
  }
}

/**
 * Whether this worktree's HEAD is a commit its own branch produced (one main reached by MERGING it),
 * rather than a commit that was already on main's line when the tree was made.
 *
 * @param worktreePath the string
 * @param mainLine the Set or literal
 * @param [deps]
 * @param deps.run the run
 * @returns
 */
export function deliveredOwnCommit(worktreePath: string, mainLine: Set<string> | null, { run = defaultRun }: { run?: typeof defaultRun; } = {}): boolean | "unknown" {
  if (mainLine === null) return "unknown";
  try {
    const head = run("git", ["rev-parse", "HEAD"], { cwd: worktreePath }).trim();
    return head === "" ? "unknown" : !mainLine.has(head);
  } catch {
    return "unknown";
  }
}

/**
 * Whether `worktreePath` shows GIT ACTIVITY within `windowMs` of `now` -- the mtime of its own PRIVATE
 * gitdir's `index`, `HEAD` and `logs/HEAD` (whichever exist), newest wins. TRISTATE for the same reason
 * as `mergeStatus`/`isWorkingTreeClean`: `git rev-parse --absolute-git-dir` failing (a corrupted worktree,
 * a `.git` file pointing nowhere) must read `"unknown"`, never `false` -- collapsing "could not check"
 * into "no recent activity" is exactly the shape this row exists to close, one layer further in.
 *
 * NAMED FAILURE MODE (see this file's own header for why this signal over the other two candidates): a
 * session editing files through a non-git tool, with no `git add`/`stash`/`commit`/`checkout` inside the
 * window, is invisible to this check and could still be pruned. Narrower than the incident this closes,
 * not a claim of completeness.
 *
 * @param worktreePath the string
 * @param [deps]
 * @param deps.run the run
 * @param deps.now Whether `worktreePath` shows GIT ACTIVITY within `windowMs` of `now` -- the mtime of its own PRIVATE gitdir's `index`, `HEAD` and `logs/HEAD` (whichever exist), newest wins.
 * @param deps.windowMs Whether `worktreePath` shows GIT ACTIVITY within `windowMs` of `now` -- the mtime of its own PRIVATE gitdir's `index`, `HEAD` and `logs/HEAD` (whichever exist), newest wins.
 * @returns
 */
export function recentGitActivity(worktreePath: string, { run = defaultRun, now = Date.now(), windowMs = ACTIVITY_WINDOW_MS }: { run?: typeof defaultRun; now?: number; windowMs?: number; } = {}): boolean | "unknown" {
  let gitDir: string;
  try {
    gitDir = run("git", ["rev-parse", "--absolute-git-dir"], { cwd: worktreePath }).trim();
  } catch {
    return "unknown";
  }
  const candidates = ["index", "HEAD", join("logs", "HEAD")].map((f) => join(gitDir, f));
  let newestMtimeMs = -Infinity;
  let sawAny = false;
  for (const path of candidates) {
    try {
      const mtimeMs = statSync(path).mtimeMs;
      sawAny = true;
      newestMtimeMs = Math.max(newestMtimeMs, mtimeMs);
    } catch {
      // this particular file may legitimately not exist (e.g. no reflog yet) -- only ALL missing is unknown
    }
  }
  if (!sawAny) return "unknown";
  return now - newestMtimeMs < windowMs;
}

/**
 * #2012: remove the untracked paths `cleanliness` established today's `main` ignores, so `git worktree
 * remove` -- which runs its own `git status` in the tree -- does not refuse the very tree this run just
 * decided to take. `false` when git could not clear them, which the caller buckets as DIRTY: a tree that
 * cannot be made removable is refused, never forced.
 *
 * ONE PATHSPEC PER PATH, and `-x` because these paths are ignored by the authority but not necessarily by
 * the tree -- `git clean` reads the tree's own rules, which are the stale ones. The pathspec is what keeps
 * this honest: nothing outside the list `cleanliness` returned can be reached.
 *
 * VERIFIED, because the alternative would be catastrophic here: a worktree's `node_modules` is a SYMLINK
 * into the primary's, and `git clean` removes the LINK and not its target (reproduced with content behind
 * the link, 2026-09-23). A recursive delete that followed the link would empty the primary's
 * `node_modules` on the hourly timer.
 *
 * @returns whether the tree is now clear of them
 */
export function clearIgnorable(worktreePath: string, ignorable: string[], { run }: { run: typeof defaultRun; }): boolean {
  if (ignorable.length === 0) return true;
  try {
    run("git", ["clean", "-fdx", "--", ...ignorable], { cwd: worktreePath });
    return true;
  } catch {
    return false;
  }
}

/**
 * #4620: THE TRACKED CHANGES IN A TREE, SEPARATED FROM ITS UNTRACKED PATHS. `cleanliness` answers one question (is it removable as
 * it stands); a salvage needs two: how many tracked entries there are, and whether any untracked path is WORK (not ignored by the
 * primary). Untracked work is never salvaged -- `stash create` does not carry it and `git worktree remove` refuses it -- so a tree
 * holding it stays DIRTY BEFORE a ref is written, and an hourly run does not leave one salvage ref per hour for a tree git will refuse.
 *
 * @param worktreePath the string
 * @param [deps]
 * @param deps.run the run
 * @param deps.ignoreAuthority the string or literal
 * @returns
 */
export function trackedStatus(worktreePath: string, { run = defaultRun, ignoreAuthority = null }: { run?: typeof defaultRun; ignoreAuthority?: string | null; } = {}): { tracked: number; untrackedWork: boolean; ignorable: string[]; intentToAdd: string[]; } | "unknown" {
  let status: string;
  try {
    status = run("git", ["status", "--porcelain", "-z"], { cwd: worktreePath });
  } catch {
    return "unknown";
  }
  const entries = status.split("\0").filter((entry) => entry !== "");
  const untracked = entries.filter((entry) => entry.startsWith("?? ")).map((entry) => entry.slice(3));
  // #825: ` A` is `git add -N`. The index holds the path with no content, so `git stash create` cannot pin it (it refuses the tree).
  const intentToAdd = entries.filter((entry) => entry.startsWith(" A ")).map((entry) => entry.slice(3));
  const ignorable: string[] = [];
  let untrackedWork = false;
  for (const path of untracked) {
    const ignored = ignoreAuthority === null ? false : ignoredByAuthority(ignoreAuthority, path, { run });
    if (ignored === "unknown") return "unknown";
    if (ignored) ignorable.push(path);
    else untrackedWork = true;
  }
  return { tracked: entries.length - untracked.length, untrackedWork, ignorable, intentToAdd };
}

/**
 * Whether every commit `branch` carries beyond its merge-base with `origin/main` has an EQUIVALENT patch
 * already on `origin/main` -- a cherry-pick, not a merge, so `isMergedIntoMain`'s ancestor check reads
 * NOT merged forever even though nothing on the branch is actually missing from history.
 *
 * `git cherry origin/main <branch>` prefixes each commit `-` (patch-id already upstream) or `+` (genuinely
 * new). Only called when `isMergedIntoMain` has already said false, so an EMPTY result here (no commits
 * ahead at all) would itself be a contradiction -- treated as "not content-merged" rather than guessed at,
 * since that shape means something is wrong with the two checks agreeing, not that the branch is clean.
 *
 * @param repoRoot the string
 * @param branch the string
 * @param [deps]
 * @param deps.run the run
 * @returns
 */
export function isContentMerged(repoRoot: string, branch: string, { run = defaultRun }: { run?: typeof defaultRun; } = {}): boolean {
  let out: string;
  try {
    out = run("git", ["cherry", "origin/main", branch], { cwd: repoRoot });
  } catch {
    return false; // could not determine -- refuse to call it content-merged
  }
  const lines = out.split("\n").filter((line) => line.trim() !== "");
  if (lines.length === 0) return false; // nothing ahead at all is isMergedIntoMain's case, not this one
  return lines.every((line) => line.startsWith("-"));
}

export const defaultRun: (cmd: string, args: string[], opts: { cwd: string; }) => string = (cmd, args, opts): string =>
  execFileSync(cmd, args, { ...opts, env: sandboxGitEnv(), encoding: "utf8" });
