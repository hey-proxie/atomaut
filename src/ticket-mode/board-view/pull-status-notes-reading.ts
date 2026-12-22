/**
 * Split out of `src/ticket-mode/board-view/pull-status-and-notes.ts` so both files stay within 500 lines (max-lines burndown).
 * Moved: MAX_PATHS_NAMED, StackBase, WAITS_ON_REVIEW, awaitingReview, brokenAt, buildableBase, finishedTrackerStatus, foldersToNarrow, hasNothingToSay, hasUnread, isBroken, isMergedAway, isStackedOn, isTooDeepFor, liveWord, mergedPartialOf, mergedPullsOf, named, outcomeStatus, overlapNote, overlapWhy, overrideNote, partialMergeOf, partialWord, pullsMerged, queueLabel, releasedLine, releasedNote, repoLabel, repoOfPull, respondOffered, retargetNote, stackBaseOf, stackNote, stackedOnWords, startWaits, terminalLink, verdictNote, waitedFor, waitsToMerge, workingNote. The reasoning each declaration carries moved with it.
 */
// @ts-check

import {
  CONCLUDED, HANDED_BACK, openPulls, type RunStatus, type ViewBlocker, type ViewEntry,
} from "./view-types-and-filters.ts";
import { pullAnswer } from "./pull-answer.ts";
import { completedEarly, settledByPulls } from "./pull-settled.ts";
import { isNotMerging, isReadyToMerge } from "./pull-readiness.ts";
import { type OverlapWait } from "./overlap-hold.ts";
import { awaitsNextPass, stepNamed } from "./plan-steps.ts";
import { blockerStepOf, isStackFullAt, openPullIn } from "./chained-step.ts";
import { parsePull } from "./pull-url.ts";
import { isStoppedFor, neverFinishes, repoOf, sequencedBlockers } from "./waits-on.ts";
import type { OverlapStackRecord } from "./overlap-stack.ts";
import { untilOf } from "./wait-deadline.ts";

/** Whether the planner broke a wait cycle at this blocker of the run (A11-497): it holds nothing, though the tracker still lists it, unless the run's own worker later waited on that ticket again ({@link isStoppedFor}). PURE. */
export const isBroken = (entry: ViewEntry, blocker: Pick<ViewBlocker, "key">): boolean => brokenAt(entry, blocker) !== undefined;

/** Whether a merged pull request of a blocker has not had its body read for this run yet (A11-206): what it declared is not known. */
export const hasUnread = (entry: ViewEntry, blocker: ViewBlocker): boolean => mergedPullsOf(blocker).some((url) => entry.blockersDeclared?.[url] === undefined);

/** The repository a GitHub pull request is in, or null for a URL that is not one. */
export const repoOfPull = (url: string): string | null => parsePull(url)?.repo ?? null;

/** A blocker a run starts on top of: its key, the open pull request it stacks on in the run's repository (none when it has none there), that repository, its branch, and the commit the branch is at there (`head`, read by the pool; null when unknown). */
export type StackBase = Readonly<{ key: string; url: string | null; repo: string; branch: string; head: string | null }>;

/**
 * What a run stacks on for `blocker`, or null when it waits for it. A blocker is stackable in the run's repository when its branch is pushed there (`head`) or
 * it has an open pull request there, since a pull request is not needed for a branch to be built on. It is not when the planner said to wait for it to merge
 * (`waitMerged`), when it is canceled or a duplicate (it holds nothing, and its branch is not built on: the run starts on the default branch), when its pull requests have all merged (its work is on the default branch), or when no
 * repository is planned or defaulted for the run. A blocker BETWEEN PLAN STEPS (A11-557, `chained-step.ts`) has merged pull requests for its earlier steps, which do not let it go: its current step's branch is stacked on. Given `entries`, the board's runs,
 * a blocker that is itself stacked on an unmerged pull request is not stacked on either, since a stack is at most two deep. PURE.
 */
export function stackBaseOf(entry: ViewEntry, blocker: ViewBlocker, entries: readonly ViewEntry[] = []): StackBase | null {
  if (!isStackedOn(entry, blocker)) return null;
  return isTooDeepFor(entry, blocker, entries) ? null : buildableBase(entry, blocker, entries);
}

/** Whether a stack on `blocker` would be three deep for the run `entry`, over the runs `entries` (A11-557): the blocker is stacked on an unmerged pull request, and the run is not stacked on it already (its recorded base, or the run it overlaps), which it keeps. PURE. */
const isTooDeepFor = (entry: ViewEntry, blocker: ViewBlocker, entries: readonly ViewEntry[]): boolean =>
  !isStackedOn(entry, blocker) && isStackFullAt(blocker, entries);

/**
 * Whether the run `entry` is already stacked on `blocker`, by its recorded base or by the run it overlaps (HEY-184). A run's pull request is based on the default branch, since GitHub will not auto-merge a stacked one, so the board starts no new stack: a run
 * that is not stacked on a blocker waits for it to merge, and a run recorded as stacked before keeps its stack until it drains. PURE.
 */
const isStackedOn = (entry: ViewEntry, blocker: ViewBlocker): boolean => entry.stackBase?.key === blocker.key || entry.overlapStack?.key === blocker.key;

/** What {@link stackBaseOf} makes of `blocker` for the run `entry`, over the runs `entries`, before the depth of the stack is judged ({@link isTooDeepFor}), or null when it has no branch to build on there. PURE. */
export function buildableBase(entry: ViewEntry, blocker: ViewBlocker, entries: readonly ViewEntry[]): StackBase | null {
  const repo = repoOf(entry);
  if (repo === null || !blocker.branch || waitsToMerge(entry, blocker)) return null;
  if (neverFinishes(blocker.state) || isMergedAway(blocker, entries)) return null;
  const url = openPullIn(blocker, repo);
  const head = blocker.head ?? null;
  return url === null && head === null ? null : { key: blocker.key, url, repo, branch: blocker.branch, head };
}

/** Whether the planner said the run waits for this blocker to merge, rather than stacking on it: its key is in the run's `waitMerged`. */
export const waitsToMerge = (entry: ViewEntry, blocker: ViewBlocker): boolean => (entry.waitMerged ?? []).includes(blocker.key);

/** Whether the blocker `blocker` is done with its pull requests, over the runs `entries`: they have merged ({@link pullsMerged}) and its run is not on a later plan step, whose branch is stacked on (A11-557). */
const isMergedAway = (blocker: ViewBlocker, entries: readonly ViewEntry[]): boolean => pullsMerged(blocker) && blockerStepOf(blocker, entries) === null;

/**
 * Whether a blocker's pull requests have merged: at least one has, and none is still open. Linear completes a ticket on a merge only where its
 * team's workflow says so, and not at all for a pull request that says `Refs`, so a run must not wait on the tracker's word alone. A canceled or
 * duplicate blocker is not read by its pull requests: its state alone lets it go ({@link isDoneFor}), and a run is never stacked on it ({@link stackBaseOf}).
 */
export function pullsMerged(blocker: ViewBlocker): boolean {
  if (blocker.state === "canceled" || blocker.state === "duplicate") return false;
  const states = Object.values(blocker.pulls ?? {});
  return states.includes("merged") && !states.includes("open");
}

/**
 * What the board says about a run stacked on its blockers: each with its open pull request, such as "Stacked on NBF-1 #12", and each without one, which
 * is stacked on its branch alone, such as "Stacked on NBF-1 (branch `x`, no pull request yet)".
 */
export const stackNote = (bases: readonly StackBase[], overlap?: OverlapStackRecord): string =>
  `Stacked on ${bases.map((base) => `${stackedOnWords(base)}${overlap?.key === base.key ? ` ${overlapWhy(overlap)}` : ""}`).join(", ")}`;

/** One base as the note names it: with its open pull request, or, without one, its branch alone. PURE. */
const stackedOnWords = ({ key, url, branch }: StackBase): string => (url === null ? `${key} (branch \`${branch}\`, no pull request yet)` : `${key} #${parsePull(url)?.number ?? url}`);

/** Why a run overlaps the run it is stacked on, as the card says it (A11-374): the first file they share, else that it claimed its whole repository. PURE. */
const overlapWhy = ({ shared }: OverlapStackRecord): string => (shared === null ? "(same repository, files not known)" : `(overlaps \`${shared}\`)`);

/**
 * What the card says about each blocker of a queued run that holds nothing because it will never finish (A11-497): "Not waiting on NBF-1: it was canceled, so it will never finish", or "marked a duplicate"; or because the planner broke a wait
 * cycle at it: "Not waiting on NBF-1: the planner broke a wait cycle here (<reason>)"; or because a person's decision ended the wait the board recorded (HEY-248): "Not waiting on NBF-1: a person's decision ended the wait". Null when
 * the run has no such blocker, and for a run that is not queued, whose blockers no longer decide anything. It is no wait, so it is never part of {@link waitNote}, whose words say what holds a run. PURE.
 */
export function releasedNote(entry: ViewEntry): string | null {
  if (entry.phase !== "queued") return null;
  const lines = sequencedBlockers(entry).map((blocker) => releasedLine(entry, blocker)).filter((line) => line !== null);
  return lines.length === 0 ? null : lines.join("; ");
}

/** What the card says of one blocker that holds nothing although it may not be done: one the planner broke a wait cycle at (A11-497), or one that will never finish. Null for any other. PURE. */
function releasedLine(entry: ViewEntry, blocker: ViewBlocker): string | null {
  const broken = isStoppedFor(entry, blocker) ? undefined : brokenAt(entry, blocker);
  if (broken?.by === "decision") return `Not waiting on ${blocker.key}: a person's decision ended the wait`;
  if (broken !== undefined) return `Not waiting on ${blocker.key}: the planner broke a wait cycle here (${broken.reason})`;
  if (!neverFinishes(blocker.state)) return null;
  return `Not waiting on ${blocker.key}: it was ${blocker.state === "canceled" ? "canceled" : "marked a duplicate"}, so it will never finish`;
}

/** The planner's break of a wait cycle at this blocker of the run (A11-497), or undefined when it broke none here. PURE. */
const brokenAt = (entry: ViewEntry, blocker: Pick<ViewBlocker, "key">): Readonly<{ key: string; reason: string; by?: "decision" }> | undefined => (entry.brokenBlockers ?? []).find(({ key }) => key.toUpperCase() === blocker.key.toUpperCase());

/** What keeps a run from starting that no other ticket does: a session's answer (`sessionWait`), and the host having no room for it (`fitWait`, HEY-143). PURE. */
export const startWaits = ({ sessionWait, fitWait }: ViewEntry): string[] => [sessionWait, fitWait?.wait].filter((wait) => wait !== undefined);

/** Why a merged blocker holds for a partial merge, as a card says it: the plan step the `Partial:` words name, else that its last merged pull request is partial. PURE. */
export function partialWord(remains: string): string {
  const step = stepNamed(remains);
  return step === null ? "its last merged pull request is partial" : `step ${step.step} of ${step.of} merged`;
}

/**
 * What a blocker's merged pull requests say remains of its ticket, or null when they leave nothing (A11-206). The bodies the run recorded (`blockersDeclared`) say it: some merged pull request declared `Partial:`
 * and none closed the ticket. Neither the blocker's pull requests nor their declarations carry a merge time, so "the last one declared partial" is read as that; in the sequence the brief gives (partial steps, then the
 * one that closes) the two agree. The blocker's own finished run on the board says it too, when its worker declared the pull requests partial and they merged, which needs no body read.
 */
export function partialMergeOf(entry: ViewEntry, blocker: ViewBlocker, entries: readonly ViewEntry[]): string | null {
  const declared = mergedPullsOf(blocker).flatMap((url) => entry.blockersDeclared?.[url] ?? []);
  if (declared.some(({ kind }) => kind === "closes")) return null;
  for (const one of declared) if (one.kind === "partial") return one.remains;
  const run = entries.find((e) => e.ticket.key === blocker.key);
  return run === undefined ? null : mergedPartialOf(run);
}

/** The merged pull requests of a blocker. PURE. */
const mergedPullsOf = (blocker: ViewBlocker): string[] => Object.entries(blocker.pulls ?? {}).filter(([, state]) => state === "merged").map(([url]) => url);

/** What a finished run's worker declared remains of its ticket, once its pull requests have merged (the run then reads Needs you, or the board queues the next step in its place), or null. PURE. */
const mergedPartialOf = (run: ViewEntry): string | null => (run.phase === "finished" && settledByPulls(run) === "completed" ? (run.partial ?? null) : null);

/** The words a blocker's live run is described by on a card: where it is, as {@link runStatus} reads its phase and fields. */
export function liveWord(run: Omit<ViewEntry, "talkFrom">): string {
  if (run.phase === "finished" || run.waiting) return "waiting on a question";
  if (run.plan) return "planning";
  if (run.review) return "in a review round";
  return run.phase === "queued" ? "queued" : "running";
}

/**
 * Why a queued run waits for an overlap: the run, its pull request's number when it has one, and every path both touch, such as "Waits for NBF-1 to push its branch: both touch pool.ts, server.ts" (an overlap is stacked on once the other run has a branch,
 * A11-374); or while the run's files are not read yet, or because one of the two claims its whole repository. When every overlap is a directory claim and no file is shared, it adds whose directory to narrow, such as "a folder claim, not a shared file: narrow NBF-1's `src/` in its plan" (A11-212). PURE.
 */
export function overlapNote(overlap: OverlapWait): string {
  const pull = overlap.pull === null ? "" : ` #${overlap.pull}`;
  // A run waits on an overlap only while there is no branch to stack on (A11-374): the run it overlaps has pushed none, and has no pull request.
  const lead = overlap.unpushed === true ? `Waits for ${overlap.key}${pull} to push its branch` : `Waits on ${overlap.key}${pull}`;
  if (overlap.repoWide !== undefined) return `${lead}: same repository, files not known`;
  if (overlap.path === null) return `${lead}: its changed files are not read yet`;
  const both = `${lead}: both touch ${named(overlap.overlaps.map(({ path }) => path))}`;
  const narrow = foldersToNarrow(overlap.overlaps);
  return narrow === null ? both : `${both}; a folder claim, not a shared file: narrow ${narrow.join(" and ")} in ${narrow.length === 1 ? "its plan" : "their plans"}`;
}

/** The most paths a card's wait line names; a hold over more says how many it leaves out. */
const MAX_PATHS_NAMED = 5;

/** The paths as the wait line lists them: the first {@link MAX_PATHS_NAMED}, then how many more there are. PURE. */
const named = (paths: readonly string[]): string =>
  (paths.length <= MAX_PATHS_NAMED ? paths : [...paths.slice(0, MAX_PATHS_NAMED), `and ${paths.length - MAX_PATHS_NAMED} more`]).join(", ");

/** Whose directory claims to narrow, as "A11-196's `ui/test/`, `ui/captures/`" for each run, when every overlap is a directory claim; null when a file is shared for real. PURE. */
function foldersToNarrow(overlaps: OverlapWait["overlaps"]): string[] | null {
  if (overlaps.some(({ folderOf }) => folderOf === null)) return null;
  const foldersOf = new Map<string, Set<string>>();
  for (const { folderOf, folder } of overlaps) {
    if (folderOf !== null && folder !== null) foldersOf.set(folderOf, (foldersOf.get(folderOf) ?? new Set()).add(`\`${folder}\``));
  }
  return [...foldersOf].map(([key, folders]) => `${key}'s ${[...folders].join(", ")}`);
}

/**
 * The repository a run's row names: the repositories it has made worktrees in, else the one it is planned for, saying whether its planner named it or its
 * project did; else the worker chooses one, which a queued run with no repository says (A11-116). PURE.
 */
export function repoLabel(entry: ViewEntry): string {
  if (entry.repos !== undefined && entry.repos.length > 0) return entry.repos.join(", ");
  const planned = repoOf(entry);
  if (planned !== null) return `${planned} (${entry.plannedRepo ? "planned" : "from its project"})`;
  return entry.phase === "queued" ? "the worker chooses the repo" : "choosing a repo";
}

/** The statuses of a run that waits on a review or a merge: the ones a board note (a stale block, a reviewer on a dialog, a reviewer herdr will not start) may turn into Needs you without taking the run's work from it. */
export const WAITS_ON_REVIEW: ReadonlySet<string> = new Set(["awaiting-review", "not-merging", "ready-to-merge", "published"]);

/**
 * The note a running run shows from its worker's `working` outcome: its reason, which says what of its own is still running; `Waiting on background work`
 * when the board reads the run as waiting on it (A11-236), with how long it has, counted from the outcome's time, when `now` is given, and the job it named
 * in place of the reason; or, once its agent has sat idle with no newer outcome for `tickets.stallMinutes`, or past the end of its wait, that it has stalled,
 * with that reason. A wait ends its words with when it ends, `, until 16:30` ({@link untilOf}). Null for any other run. A waiting run's status is Waiting ({@link workStatus}), a stalled run's stays In progress:
 * nothing is asked of a person, and a stalled run is only flagged so it is not forgotten.
 */
export function workingNote(entry: ViewEntry, now?: number): Readonly<{ text: string; stalled: boolean; waiting: boolean }> | null {
  const note = entry.working;
  if (entry.phase !== "running" || note === undefined) return null;
  if (note.stalled === true) {
    // `stallReason` is queue.ts's BACKGROUND_GONE when the pane showed no background work; this module imports nothing, so it reads the reason as text.
    return { text: `Stalled: ${note.stallReason ?? "idle with no newer outcome"} since it said: ${note.reason}`, stalled: true, waiting: false };
  }
  if (note.waiting !== true) return { text: note.reason, stalled: false, waiting: false };
  // A wait the worker declared (A11-245) reads as the board last read it, which the poll stored on the note: `Waiting on fleet job 123 (4 of 6 pages, about 20 min)`.
  if (note.waitText !== undefined) return { text: `${note.waitText}${untilOf(note)}`, stalled: false, waiting: true };
  const lasted = now === undefined || note.at === undefined ? "" : ` for ${waitedFor(now - note.at)}`;
  return { text: `Waiting on background work${lasted}: ${note.waitingOn ?? note.reason}${untilOf(note)}`, stalled: false, waiting: true };
}

/** How long a wait has run, as the board says a duration: `5 min`, `1 h 28 min`. PURE. */
function waitedFor(ms: number): string {
  const minutes = Math.max(0, Math.round(ms / 60_000));
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

/**
 * The line the board shows for a finished run whose reviewer's verdict is not on one of its pull requests (A11-83), or null when every verdict is.
 * The run's status does not change for it: no person is waited on, since the pool starts a fresh reviewer for the head every fifteen minutes until its verdict is posted (A11-485), and the line says when the next one is.
 * Only an open pull request is owed a verdict (A11-488): the pool clears the line only when it watches the run, and it stops watching one whose pull requests have all merged or closed, so the line it last
 * recorded would otherwise stay on the run, and the `unrouted-human-wait` signal, which reads this, would list it for good.
 */
export function verdictNote(entry: ViewEntry): string | null {
  return entry.phase === "finished" && entry.verdictNotPosted !== undefined && openPulls(entry).length > 0 ? entry.verdictNotPosted : null;
}

/**
 * The line the board shows for a finished run with a stacked pull request whose base needs saying (A11-106), one per pull request, or null when none does.
 * The run's status does not change for it: a person reads what is needed, and the sweep clears it once the base is current.
 */
export function retargetNote(entry: ViewEntry): string | null {
  const notes = entry.phase === "finished" ? Object.values(entry.retargets ?? {}) : [];
  return notes.length > 0 ? notes.join("; ") : null;
}

/**
 * The note a run started past its overlap keeps on its row, for as long as it is on the board (A11-125): which run it overlapped, and where, such as
 * "Started anyway: it overlapped A11-98 #12 on src/pool.ts; a person overrode the wait". Null for a run started any other way. PURE.
 */
export function overrideNote(entry: ViewEntry): string | null {
  const override = entry.overlapOverride;
  if (override === undefined) return null;
  const pull = override.pull === null ? "" : ` #${override.pull}`;
  const where = override.path === null ? "before its changed files were read" : `on ${override.path}`;
  return `Started anyway: it overlapped ${override.holder}${pull} ${where}; a person overrode the wait`;
}

/** Whether a finished run offers Respond to review: a pull request is open, its tracker and pull requests have not settled it, and it did not conclude or get stopped (A11-154). PURE. */
export function respondOffered(entry: ViewEntry, status: string): boolean {
  const kind = entry.outcome?.kind ?? "";
  const settled = status === "completed" || status === "cancelled";
  return openPulls(entry).length > 0 && !settled && !CONCLUDED.has(kind) && kind !== "stopped";
}

/** Whether a finished run left nothing to talk about: it has no outcome, was stopped, concluded, or is completed or canceled. PURE. */
export function hasNothingToSay(kind: string | undefined, status: string): boolean {
  return kind === undefined || kind === "stopped" || CONCLUDED.has(kind) || status === "completed" || status === "cancelled";
}

/**
 * The status a finished run's tracker or pull requests decide, or null while they decide none: a ticket completed early or by the tracker, canceled or
 * duplicated, and pull requests that settled the run -- a partial one that merged asks a person or waits for the next pass (A11-168, HEY-140). `entry` is the finished run.
 */
export function finishedTrackerStatus(entry: ViewEntry): RunStatus | null {
  // The tracker's integration completed a ticket whose work is partial, and the board could not put it back: a person is asked, ahead of the tracker's word (A11-178).
  if (completedEarly(entry)) return "needs-you";
  if (entry.trackerState === "completed") return "completed";
  if (entry.trackerState === "canceled" || entry.trackerState === "duplicate") return "cancelled";
  const settled = settledByPulls(entry);
  // A pull request declared partial that merged does not finish the run: the board queued the next step in its place, or, where it could not, a person is asked (A11-168). A merged pass of a repeating step asks nobody while the run is live (HEY-140).
  if (settled === "completed" && entry.partial !== undefined) return awaitsNextPass(entry) ? "waiting" : "needs-you";
  if (settled !== null) return settled;
  return null;
}

/**
 * The status a finished run's outcome decides: a draft or ready pull request awaits review or reads Published, a reviewed one is Ready to merge only where
 * it is approved and green at its head, and the rest reads as its outcome says (A11-179). `entry` is the finished run.
 */
export function outcomeStatus(entry: ViewEntry): RunStatus {
  const kind = entry.outcome?.kind ?? "";
  if (kind === "draft-pr") return "awaiting-review";
  // A ready-pr run is never Ready to merge, but a machine that publishes before review posts it, and once posted it reads Published as a reviewed run does.
  if (kind === "ready-pr") return entry.published ? "published" : awaitingReview(entry);
  // A reviewed outcome says the worker's feedback round ended, not that GitHub would merge: the pull requests have to be approved at their head and green there (A11-179).
  if (kind === "reviewed") return entry.published ? "published" : isReadyToMerge(entry) ? "ready-to-merge" : awaitingReview(entry);
  if (kind === "needs-human" && pullAnswer(entry) !== null) return awaitingReview(entry);
  if (HANDED_BACK.has(kind)) return "needs-you";
  if (kind === "checked") return "checked";
  if (kind === "done") return "completed";
  return kind === "stopped" ? "cancelled" : "failed";
}

/**
 * What a run with an open pull request that nobody has merged reads: Awaiting review, except that a pull request approved at its head with green checks that nothing merges for 15 minutes (`NOT_MERGING_MINUTES`) reads
 * "Approved, not merging", since waiting for a review is not what it does (A11-291). A draft is left out: its Approve is what it waits for. Ready to merge is left as it is: Approve and Publish are offered from it.
 */
const awaitingReview = (entry: ViewEntry): RunStatus => (isNotMerging(entry) ? "not-merging" : "awaiting-review");

/**
 * The web address of a run's live terminal: `template` (the host file's `tickets.terminal`) with the run's `{workspace}`, `{pane}` and `{key}`
 * filled in, each encoded for a URL. Null when the machine serves no terminal or the run holds no pane.
 */
export function terminalLink(template: string | null, entry: ViewEntry): string | null {
  if (template === null || entry.workspace === undefined || entry.pane === undefined) return null;
  const values: Readonly<Record<string, string>> = { workspace: entry.workspace, pane: entry.pane, key: entry.ticket.key };
  return template.replace(/\{(workspace|pane|key)\}/g, (_, name: string) => encodeURIComponent(values[name]));
}

/** The Queue button's words for `count` selected tickets, `planning` of which are planned first. */
export function queueLabel(count: number, planning = 0): string {
  if (count === 0) return "Select tickets to queue";
  const queue = `Queue ${count} ticket${count === 1 ? "" : "s"}`;
  if (planning === 0) return queue;
  const which = planning < count ? String(planning) : count === 1 ? "it" : "all";
  return `${queue}, planning ${which} first`;
}
