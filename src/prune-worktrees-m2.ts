/**
 * Split out of `src/prune-worktrees.ts` so every part stays within 500 lines (max-lines burndown, module 33 declarations).,Moved: CALLER, CLOSED_ROW_RELEASE_AGE_MS, MAX_REMOVALS_PER_RUN, OpenPulls, PAUSE_BETWEEN_REMOVALS_MS, PULL_LIST_LIMIT, Recovery, ReportedWorktree, SALVAGE_IDENTITY, SALVAGE_REF_PREFIX, VERDICT_BUCKET, WorktreeAssessment, assessWorktree, claimThenRemove, classify, discardPinnedEdits, failureDetail, intentToAddNote, listOpenPulls, pinRef, pushSection, readCommit, recoveryNote, removeAndRecord, removeByRecovery, removeWorktree, rootOf, salvageTracked, salvageTreeKey, salvageTreeName, sleep, ticketHoldFrom, ticketSettingsIn. The reasoning each declaration carries moved with it.
 */
// @ts-check

import { createHash } from "node:crypto";
import { statSync } from "node:fs";
import { basename } from "node:path";
import {
  cleanliness, detachedMergeStatus, mergeStatus, type WorktreeEntry,
} from "./lib/worktree-git.ts";
import { claimRefusal, defaultGh, recordRemoval, type Gh } from "./worktree-removal.ts";
import { readOpenPullHeads, type OpenPullHeads } from "./ticket-port/open-pull-heads.ts";
import { REPO } from "./project-identity.ts";
import { ticketWorktreeHold, type TicketHold } from "./ticket-mode/worktree-hold.ts";
import {
  clearIgnorable, defaultRun, isContentMerged, recentGitActivity,
} from "./prune-worktrees-m1.ts";

/**
 * #3850: HOW LONG A TREE WHOSE ROW HAS CLOSED MUST BE UNTOUCHED BEFORE ITS STAMP STOPS HOLDING IT. `heldByOwner` reads `.a11y-owner`,
 * a COPY of a claim nobody releases, so a tree whose row closed and whose session ended stayed HELD for ever: the 2026-10-06 run
 * refused 269 of 336 worktrees for that reason. The row's state is the fact and the stamp is the copy, so a CLOSED row plus this much
 * git quiet is "the session is gone". SIX HOURS IS A CHOICE, NOT A MEASUREMENT: it is longer than the ten-minute window that guards
 * a command (#220) and than the idle of a session between wakes that #2020 describes in hours, and short enough that a finished tree
 * does not stand through a working day of new claims. The row being closed, not the clock, is what makes a tree finished.
 */
export const CLOSED_ROW_RELEASE_AGE_MS = 6 * 60 * 60 * 1000;

/**
 * #3850: THE MOST TREES ONE RUN REMOVES. Deleting a tree is a `node_modules` unlink, and 336 of them at once is the I/O burst that
 * helped hang the host on 2026-10-06 (#3846). A backlog drains over the hourly runs instead: 25 a run clears the 269 refused in
 * about eleven, and the unit runs niced.
 */
export const MAX_REMOVALS_PER_RUN = 25;

/**
 * #3850: the pause between two removals in one run, so the unlinks do not arrive back to back. SHORT ON PURPOSE: the unit's `Nice=19` and
 * `IOSchedulingClass=idle` are what keep a removal from competing with a session; this only stops twenty-five of them queueing as one burst.
 */
export const PAUSE_BETWEEN_REMOVALS_MS = 250;

/** @type {(ms: number) => void} A synchronous sleep: the whole tool is synchronous, and the pause is the point of the run's shape. */
export const sleep: (ms: number) => void = (ms): void => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };

/** What the removal log names as the asker: this file's own CLI, run hourly by `a11ign-worktree-prune.service`. */
const CALLER = "prune-worktrees.ts";

export type WorktreeAssessment = { path: string, branch: string | null, merge: "merged" | "not-merged" | "unknown", workingTreeClean: boolean | "unknown", contentMerged: boolean, recentlyActive: boolean | "unknown", ignorable: string[], };

/** `recovery` is the line a removed DIRTY tree prints (#4620) and `salvaged` the refs it was pinned under; `reason` is why a DIRTY one stayed. */
export type ReportedWorktree = { path: string, branch: string | null, cleared?: string[], recovery?: string, salvaged?: string[], reason?: string };

/**
 * #4620: WHERE A DIRTY TREE'S WORK IS PINNED BEFORE THE TREE IS REMOVED, and the one place this tool writes a ref. `refs/salvage/*` is
 * never pruned by this tool (nor read as a branch by anything here): the ref is the work, and a person decides when it goes.
 */
export const SALVAGE_REF_PREFIX = "refs/salvage/";

/** A salvage commit is authored by the tool, so a host with no git identity configured can still make one and the author names its origin. */
const SALVAGE_IDENTITY = ["-c", "user.name=prune-worktrees", "-c", "user.email=prune-worktrees@localhost"];

/** What a DIRTY tree needs before removal: `salvage` is whether tracked edits must be pinned first; `ignorable` is `cleanliness`'s. */
export type Recovery = { head: string, branch: string | null, salvage: boolean, ignorable: string[], intentToAdd: string[] };

/**
 * Which `PruneReport` bucket a `classify` verdict other than `"remove"` lands in.
 * @type {Record<"dirty" | "cherry-picked" | "inconclusive" | "active",
 *   "dirty" | "cherryPicked" | "inconclusive" | "active">}
 */
export const VERDICT_BUCKET: Record<"dirty" | "cherry-picked" | "inconclusive" | "active", "dirty" | "cherryPicked" | "inconclusive" | "active"> = {
  active: "active", "cherry-picked": "cherryPicked", inconclusive: "inconclusive", dirty: "dirty",
};

/** How many open PRs one listing reads. A listing that fills the limit may be short, so it is refused rather than trusted. */
export const PULL_LIST_LIMIT = 1000;

/** `read: false` carries the reason; a failed listing is never an empty list, because "could not read" is not "nobody has a PR open". */
export type OpenPulls = OpenPullHeads;

/** The directory the prune walks from: the positional argument in `argv` when it names a directory, and where the process is otherwise. */
export function rootOf(argv: string[]): string {
  const repoRoot = argv.slice(2).find((a) => !a.startsWith("--")) ?? process.cwd();
  return statSync(repoRoot).isDirectory() ? repoRoot : process.cwd();
}

/** Appends a header plus one indented line per entry -- and nothing at all when `entries` is empty.
 * @param lines @param {ReportedWorktree[]} entries @param {string} header */
export function pushSection(lines: string[], entries: ReportedWorktree[], header: string) {
  if (entries.length === 0) return;
  lines.push(header);
  for (const e of entries) lines.push(`  ${e.path}  (${e.branch ?? "detached"})${e.reason === undefined ? "" : `: ${e.reason}`}`);
}

/**
 * Every open PR of the repo, or the reason they could not be read. The read is `readOpenPullHeads` (ticket-port); the runner is
 * `defaultGh`, whose spawn lives in worktree-removal.ts with the other removal reads.
 * @param [deps]
 * @param deps.gh the Gh
 * @returns
 */
export function listOpenPulls({ gh = defaultGh }: { gh?: Gh; } = {}): OpenPulls {
  return readOpenPullHeads(REPO, gh, PULL_LIST_LIMIT);
}

/**
 * #2782: THE ROW'S CLAIM, LAST OF THE REFUSALS BECAUSE IT IS THE ONLY ONE THAT COSTS AN API CALL and is asked only of a tree every
 * other check has passed; then the removal itself, with its log line. `.a11y-owner` (read by `heldByOwner`) is the COPY of the claim
 * that a claim's re-creation can lose; the `session:` label on the row is the fact itself.
 *
 * @param reported the worktree being removed, as the report listed it
 * @param ignorable the untracked paths `cleanliness` established today's `main` ignores
 * @param deps `claim` and `record` default to the real ones
 * @param deps.claim `claim` and `record` default to the real ones
 * @param deps.dryRun the boolean
 * @param deps.run the run
 * @param deps.record `claim` and `record` default to the real ones
 * @param deps.remove the function
 * @param deps.recovery the Recovery or literal
 * @param deps.repoRoot the string
 * @param deps.now the number
 * @returns (#4620: with `recovery`, a refusal says why)
 */
export function claimThenRemove(reported: ReportedWorktree, ignorable: string[], { claim = claimRefusal, dryRun, run, remove, record = recordRemoval, recovery = null, repoRoot = "", now = 0 }: {
        claim?: typeof claimRefusal; dryRun: boolean; run: typeof defaultRun; record?: typeof recordRemoval;
        remove: (path: string, deps: { run: typeof defaultRun; }) => void;
        recovery?: Recovery | null; repoRoot?: string; now?: number;
    }): { into: "removed"; salvaged?: string[]; } | { into: "dirty"; reason?: string; } | { into: "held"; reason: string; } {
  const claimed = claim(reported);
  if (claimed.refused) return { into: "held", reason: claimed.reason };
  // `dryRun` SKIPS THE REMOVAL AND NOTHING ELSE -- same walk, same predicate, same buckets. The
  // listing has to come from the tool that owns the decision, because the alternative was measured:
  // a hand-rolled re-implementation of this predicate reported 99 of 114 worktrees "unmerged" on a
  // tree where a directly-tested branch was merged. A uniform answer across a varied set is a broken
  // checker, and re-implementing a predicate beside the thing that owns it is this repository's
  // fact-stated-twice shape, arriving through a listing.
  //
  // AND THE TOOL'S SAFETY AND THE HAZARD ARE ABOUT DIFFERENT THINGS. This guarantees the BRANCH is
  // merged and the TREE is clean. The hazard is about the SESSION: whether anyone is standing in that
  // directory. A merged, clean worktree can still be somebody's current working directory, and no
  // branch-level check can see that -- their next `cd` fails and the command runs in the PRIMARY
  // checkout instead, which is the fleet-driving tree `assertFleetRunsThisCheckout` hashes.
  // #2012: the paths today's `main` ignores go first, or git's own check refuses the removal. A tree
  // that cannot be cleared is DIRTY -- the refusal this replaces, reached by measurement rather than
  // by a stale rule.
  if (dryRun) return { into: "removed" };
  if (recovery !== null) return removeByRecovery(reported, ignorable, recovery, { run, remove, record, repoRoot, now });
  const removal = removeAndRecord(reported, ignorable, { run, remove, record });
  if (removal.done) return { into: "removed" };
  return removal.logged ? { into: "dirty" }
    : { into: "held", reason: "the removal log could not be written -- a delete nobody can see is refused (#2782)" };
}

/**
 * #4620: THE REMOVAL OF A DIRTY TREE, AFTER ITS WORK IS A REF. The salvage comes AFTER the row's claim (a tree the claim refuses is
 * never salvaged, so no ref is left for a tree that stays) and BEFORE the log line, so the line names the refs; the pinned edits are
 * then discarded (`discardPinnedEdits`) so git's own guard, which refuses a modified tree, is satisfied without `--force`. A removal git
 * refuses (a lock, a submodule, an edit that arrived since the salvage) buckets the tree as DIRTY with git's own words: it never
 * ends the run, which would put the same tree at the front of every hour's walk and starve the ones behind it.
 *
 * @param reported the worktree being removed, as the report listed it
 * @param ignorable the untracked paths `cleanliness` established today's `main` ignores
 * @param recovery what the dirty tree needs before removal, from the recovery read
 * @returns
 */
function removeByRecovery(reported: ReportedWorktree, ignorable: string[], recovery: Recovery, { run, remove, record, repoRoot, now }: {
        run: typeof defaultRun; remove: (path: string, deps: { run: typeof defaultRun; }) => void;
        record: typeof recordRemoval; repoRoot: string; now: number;
    }): { into: "removed"; salvaged?: string[]; } | { into: "dirty"; reason: string; } | { into: "held"; reason: string; } {
  let salvaged: string[] | undefined;
  let edits: string | null = null;
  if (recovery.salvage) {
    const made = salvageTracked(reported.path, repoRoot, recovery, { run, now });
    if ("reason" in made) return { into: "dirty", reason: made.reason };
    salvaged = made.refs;
    edits = made.edits;
  }
  const reason = salvaged !== undefined
    ? `dirty tree removed once its tracked changes were pinned under ${salvaged.join(", ")} (#4620)`
    : `dirty tree removed once its commits read back as refs/heads/${recovery.branch} at ${recovery.head} (#4620)`;
  try {
    // The discard runs INSIDE the logged removal -- after its `removing` line, before git's own removal -- so a destructive step is a line.
    const discardThenRemove = (path: string, deps: { run: typeof defaultRun; }) => {
      if (edits !== null) discardPinnedEdits(path, edits, run);
      remove(path, deps);
    };
    const removal = removeAndRecord(reported, ignorable, { run, remove: discardThenRemove, record, reason });
    if (removal.done) return { into: "removed", salvaged };
    return removal.logged ? { into: "dirty", reason: "the ignored entries could not be cleared" }
      : { into: "held", reason: "the removal log could not be written -- a delete nobody can see is refused (#2782)" };
  } catch (cause) {
    const refs = salvaged !== undefined ? `; its work stays at ${salvaged.join(", ")}` : "";
    return { into: "dirty", reason: `git refused the removal (${(cause as Error).message.split("\n")[0]})${refs}` };
  }
}

/**
 * #2782: THE REMOVAL, WITH ITS LINE. One `removing` line BEFORE the delete and one `removed` or `failed` after it, so the
 * log names a tree whose removal was begun and never finished, and so a crash mid-delete is still a line. A log that cannot be
 * written REFUSES the removal (`logged: false`): a delete nobody can see is the defect this row exists to end.
 *
 * @param reported the worktree being removed, as the report listed it
 * @param ignorable the untracked paths `cleanliness` established today's `main` ignores
 * @param deps `reason` is the log's: "merged, clean ..." unless #4620 removed the tree by a ref
 * @param deps.run the run
 * @param deps.remove the function
 * @param deps.record the record
 * @param deps.reason `reason` is the log's: "merged, clean ..." unless #4620 removed the tree by a ref
 * @returns
 */
function removeAndRecord(reported: ReportedWorktree, ignorable: string[], { run, remove, record, reason = "merged, clean, inactive and not held" }: {
        run: typeof defaultRun; remove: (path: string, deps: { run: typeof defaultRun; }) => void;
        record: typeof recordRemoval; reason?: string;
    }): { done: true; } | { done: false; logged: boolean; } {
  const line = { path: reported.path, branch: reported.branch, caller: CALLER, reason };
  try {
    record({ ...line, event: "removing" });
  } catch {
    return { done: false, logged: false };
  }
  try {
    const cleared = removeWorktree(reported.path, ignorable, { run, remove });
    record({ ...line, event: cleared ? "removed" : "refused", detail: cleared ? undefined : "could not clear the ignored entries" });
    return cleared ? { done: true } : { done: false, logged: true };
  } catch (cause) {
    record({ ...line, event: "failed", detail: (cause as Error).message });
    throw cause;
  }
}

/**
 * Clear first, then remove -- and report a tree whose ignorable paths could not be cleared as NOT removed,
 * so the caller buckets it exactly where the stale rule used to put it. A tree that cannot be made
 * removable is refused; it is never forced.
 *
 * @returns
 */
function removeWorktree(worktreePath: string, ignorable: string[], { run, remove }: { run: typeof defaultRun; remove: (path: string, deps: { run: typeof defaultRun; }) => void; }): boolean {
  if (!clearIgnorable(worktreePath, ignorable, { run })) return false;
  remove(worktreePath, { run });
  return true;
}

/**
 * #4620: THE SALVAGE. Pins what the tree holds that no branch does, READS EACH REF BACK, and only then reports the refs the caller
 * may remove the tree on. A DETACHED head is pinned first (`<name>-<hash>-head-<epoch>`); tracked edits are `git stash create`d (tracked
 * only: no `-u`, so an untracked pile is never swept in) and pinned as `<name>-<hash>-<epoch>`, where `<hash>` is `salvageTreeKey`'s
 * digits of the path. Nothing here moves the working tree, the index or any existing ref.
 *
 * IDEMPOTENT, because the prune is hourly and git has guards of its own: a tree salvaged, then refused by `git worktree remove`
 * (a lock, a submodule) is looked at again an hour later, and writing a second ref for work already pinned would leave 24 a day.
 * An existing ref for the same tree whose commit has the SAME tree object and the same first parent is the same work and is reused.
 *
 * @returns the refs and the commit holding the edits (the one the tree is
 *   then held to, see `discardPinnedEdits`), or why none could be trusted -- the tree then stands, DIRTY
 */
export function salvageTracked(worktreePath: string, repoRoot: string, recovery: Recovery, { run, now }: { run: typeof defaultRun; now: number; }): { refs: string[]; edits: string; } | { reason: string; } {
  const epoch = Math.floor(now / 1000);
  const name = salvageTreeKey(worktreePath);
  const mine = new RegExp(`^${SALVAGE_REF_PREFIX}${name.replace(/[.]/g, "\\.")}-(head-)?\\d+$`);
  try {
    const listed = run("git", ["for-each-ref", "--format=%(refname) %(objectname) %(tree) %(parent)", `${SALVAGE_REF_PREFIX}${name}-*`], { cwd: repoRoot })
      .split("\n").filter((line) => line.trim() !== "").map((line) => line.split(" "))
      .filter(([ref]) => mine.test(ref));
    // #825: stash create comes BEFORE any ref is written, so a tree it refuses leaves no head pin behind for the next hour to find.
    const created = run("git", [...SALVAGE_IDENTITY, "stash", "create"], { cwd: worktreePath }).trim();
    if (recovery.intentToAdd.length > 0) {
      return { reason: `${intentToAddNote(recovery.intentToAdd)}, which cannot be pinned, so the tree is refused` };
    }
    if (created === "") {
      return { reason: "`git stash create` printed no commit for a tree that reads as carrying tracked changes, so there is nothing to read back" };
    }
    const refs: string[] = [];
    if (recovery.branch === null) {
      const pinned = listed.find(([ref, sha]) => /-head-\d+$/.test(ref) && sha === recovery.head);
      refs.push(pinned !== undefined ? pinned[0] : pinRef(repoRoot, `${SALVAGE_REF_PREFIX}${name}-head-${epoch}`, recovery.head, run));
    }
    const createdTree = run("git", ["rev-parse", "--verify", `${created}^{tree}`], { cwd: repoRoot }).trim();
    const same = listed.find(([ref, , tree, parent]) => !/-head-\d+$/.test(ref) && tree === createdTree && parent === recovery.head);
    refs.push(same !== undefined ? same[0] : pinRef(repoRoot, `${SALVAGE_REF_PREFIX}${name}-${epoch}`, created, run));
    return { refs, edits: same !== undefined ? readCommit(repoRoot, same[0], run) : created };
  } catch (cause) {
    const holds = recovery.intentToAdd.length > 0 ? `${intentToAddNote(recovery.intentToAdd)}; ` : "";
    return { reason: `${holds}its work could not be pinned under ${SALVAGE_REF_PREFIX} and read back (${failureDetail(cause)})` };
  }
}

/** Creates `ref` at `sha` (refusing to move one that exists) and reads it back; THROWS unless it reads back as `sha`. */
function pinRef(repoRoot: string, ref: string, sha: string, run: typeof defaultRun): string {
  run("git", ["check-ref-format", ref], { cwd: repoRoot });
  run("git", ["update-ref", ref, sha, ""], { cwd: repoRoot });
  const back = readCommit(repoRoot, ref, run);
  if (back !== sha) throw new Error(`${ref} reads back as ${back === "" ? "nothing" : back}, not ${sha}`);
  return ref;
}

/** `git rev-parse --verify <rev>^{commit}`'s sha; THROWS when the name does not resolve to a commit. */
export function readCommit(cwd: string, rev: string, run: typeof defaultRun): string {
  return run("git", ["rev-parse", "--verify", "--quiet", `${rev}^{commit}`], { cwd }).trim();
}

/**
 * #4620: WHAT A FAILED GIT COMMAND SAYS, FOR THE LINE THAT NAMES IT. `execFileSync` puts git's own words in `stderr` and only the
 * command line in `message`, so the message alone said "Command failed: git ... stash create" and not the cause. The first 200
 * characters, on one line, so a reader of the report can name the cause without the journal.
 */
function failureDetail(cause: unknown): string {
  const stderr = (cause as { stderr?: unknown }).stderr;
  const said = typeof stderr === "string" ? stderr : Buffer.isBuffer(stderr) ? stderr.toString("utf8") : "";
  const words = said.trim() !== "" ? said : cause instanceof Error ? cause.message : String(cause);
  return words.replace(/\s+/g, " ").trim().slice(0, 200);
}

/**
 * #4620: THE REF COMPONENT THAT NAMES ONE TREE. A directory name is shared (`a/tree`, `b/tree`, the `tree` and `project` under
 * every session's scratchpad), and one run's epoch is shared by every tree it salvages, so the name alone gave two trees one ref.
 * Eight hex digits of the absolute path tell them apart; the name stays first so a reader of `refs/salvage/` still sees which tree.
 */
function salvageTreeKey(worktreePath: string): string {
  return `${salvageTreeName(worktreePath)}-${createHash("sha256").update(worktreePath).digest("hex").slice(0, 8)}`;
}

/** A tree's directory name as one ref component: what git allows, nothing it could mistake for a range, a lock or a hidden name. */
function salvageTreeName(worktreePath: string): string {
  const name = basename(worktreePath).replace(/[^A-Za-z0-9._-]+/g, "-").replace(/\.{2,}/g, ".").replace(/^[.-]+/, "");
  return name === "" ? "tree" : name;
}

/**
 * #825: THE INTENT-TO-ADD ENTRIES A TREE HOLDS, NAMED FOR A READER: the count, and the first three paths with the rest counted. `git add -N`
 * records a path in the index with no content, which `git stash create` refuses (`not uptodate. Cannot merge.`), so such a tree is refused
 * and the reason names the entries rather than git's first one alone.
 *
 * @returns
 */
function intentToAddNote(paths: string[]): string {
  const shown = paths.slice(0, 3).join(", ");
  const more = paths.length > 3 ? ` and ${paths.length - 3} more` : "";
  return `it holds ${paths.length} intent-to-add ${paths.length === 1 ? "entry" : "entries"} (${shown}${more})`;
}

/**
 * #4620: MAKE THE TREE CLEAN BY DISCARDING EXACTLY WHAT IS PINNED, so `git worktree remove` -- WITHOUT `--force`, which the row
 * forbids and which stays the last guard -- has nothing of the tree's to refuse. Git refuses any tree with a modified tracked file
 * (measured: `contains modified or untracked files, use --force to delete it`), so a salvage that stopped at the ref could never
 * be followed by a removal. THE ORDER IS THE SAFETY: this runs only after `salvageTracked` read every ref back, and it first asks
 * git whether the working tree still EQUALS the pinned commit (`diff --quiet <commit>`: tracked paths only, staged and unstaged
 * alike), so an edit made after the salvage is a refusal rather than a discard. Untracked paths are not touched by `reset --hard`.
 *
 * @param worktreePath @param {string} edits the commit `salvageTracked` pinned @param {typeof defaultRun} run
 */
function discardPinnedEdits(worktreePath: string, edits: string, run: typeof defaultRun) {
  try {
    run("git", ["diff", "--quiet", edits], { cwd: worktreePath });
  } catch {
    throw new Error(`the tree changed since its tracked edits were pinned at ${edits.slice(0, 12)}, so they are not all in a ref`);
  }
  run("git", ["reset", "--hard", "--quiet", "HEAD"], { cwd: worktreePath });
}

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
 * @returns
 */
export function assessWorktree(repoRoot: string, entry: WorktreeEntry, { run, now, ignoreAuthority = null }: { run: typeof defaultRun; now: number; ignoreAuthority?: string | null; }): Pick<WorktreeAssessment, "merge" | "workingTreeClean" | "contentMerged" | "recentlyActive" | "ignorable"> {
  // #696: THIS SAID `: "not-merged"` FOR A DETACHED WORKTREE -- an assertion, not a measurement, and
  // false for twelve of the fifteen detached trees on the live host (0 uncommitted, 0 commits
  // `origin/main` lacks). A commit's merged-ness needs no branch NAME: `merge-base --is-ancestor` takes
  // the commit directly. Detachment makes the STANDING question unanswerable, and made nothing else so.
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
 * @returns
 */
export function classify({ merge, workingTreeClean, contentMerged, recentlyActive }: Pick<WorktreeAssessment, "merge" | "workingTreeClean" | "contentMerged" | "recentlyActive">): "remove" | "dirty" | "cherry-picked" | "inconclusive" | "active" {
  if (merge === "unknown" || workingTreeClean === "unknown" || recentlyActive === "unknown") return "inconclusive";
  if (merge === "merged" && workingTreeClean) return recentlyActive ? "active" : "remove";
  if (merge === "not-merged" && contentMerged) return "cherry-picked";
  return "dirty";
}

/**
 * #4620: the report's words for a tree removed by a ref -- `{}` for an ordinary removal -- so the work is findable from the line
 * that says its directory is gone. A dry run has made no ref, so it says one WOULD be.
 * @param recovery @param {string[] | undefined} salvaged @param {boolean} dryRun
 * @returns
 */
export function recoveryNote(recovery: Recovery | null, salvaged: string[] | undefined): Pick<ReportedWorktree, "recovery" | "salvaged"> {
  if (recovery === null) return {};
  if (!recovery.salvage) return { recovery: `its commits stay on branch ${recovery.branch} at ${recovery.head.slice(0, 12)}` };
  if (salvaged === undefined) return { recovery: `tracked changes would first be pinned under ${SALVAGE_REF_PREFIX}` };
  return { recovery: `tracked changes salvaged to ${salvaged.join(", ")}`, salvaged };
}

/**
 * HEY-84: the hold over ticket-mode trees, from this machine's ticket settings (the host file `env` names) and the board's queue. Settings that
 * cannot be read (a host without ticket mode) hold nothing, and `notice` is the line that says so: a prune that stopped there would leave every
 * other tree on the host unpruned. Anything else that fails here ends the run, which removes nothing. The modules are imported late, so that a caller of this file's other
 * names does not load ticket mode.
 */
export async function ticketHoldFrom(env: Record<string, string | undefined> = process.env): Promise<{ hold: TicketHold; notice: string | null; }> {
  const read = await ticketSettingsIn(env);
  if ("unreadable" in read) return { hold: () => null, notice: `ticket worktrees: not held (ticket settings unreadable: ${read.unreadable})` };
  const { isLive, SETTLED } = await import("./ticket-mode/queue/queue-entries-and-outcomes.ts");
  const { queueFileOf } = await import("./install/instance-queue.ts");
  const { settings } = read;
  return { hold: ticketWorktreeHold({ worktreeRoot: settings.worktreeRoot, queuePath: queueFileOf(settings), settled: SETTLED, isLive }), notice: null };
}

/** The ticket settings of the host file `env` names, or the first line of why they cannot be read. */
async function ticketSettingsIn(env: Record<string, string | undefined>) {
  const { readTicketSettings } = await import("./ticket-mode/settings.ts");
  try {
    return { settings: readTicketSettings(env) };
  } catch (error) {
    return { unreadable: String((error as Error).message).split("\n")[0] };
  }
}
