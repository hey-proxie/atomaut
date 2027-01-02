/** The line the board shows for a run that waits: on its blockers, its plan, a path another run holds, or a blocker that was released. */
import { blockersFailureNote, retryTime } from "../../queue/waits/start-reads.ts";
import { stillHeldWhy } from "../file-holds/file-release.ts";
import { overlapWait } from "../file-holds/overlap-hold.ts";
import type { OverlapWait } from "../file-holds/overlap-hold.types.ts";
import { holdsNote, reservationNote, reservedBy } from "../file-holds/overlap-reserve.ts";
import { roundKeptFor } from "../pull-reviews/open-pull-rounds.ts";
import { pushStepWait, stackDepthWait } from "../steps/chained-step.ts";
import type { ViewBlocker, ViewEntry } from "../view-types-and-filters.ts";
import { crashedWait, isCrashedBlocker } from "../waits/crashed-blockers.ts";
import { doesNeverFinish, isStoppedFor, repositoryOf, sequencedBlockers } from "../waits-on.ts";
import { brokenAt, isWaitingToMerge } from "./blocker-facts.ts";
import { buildableBase } from "./blocker-stacking.ts";
import { holdReason, waitsOn } from "./status-and-holds.ts";

/**
 * What the card says about each blocker of a queued run that holds nothing because it will never finish (A11-497): "Not waiting on NBF-1: it was canceled, so it will never finish", or "marked a duplicate"; or because the planner broke a wait
 * cycle at it: "Not waiting on NBF-1: the planner broke a wait cycle here (<reason>)"; or because a person's decision ended the wait the board recorded (HEY-248): "Not waiting on NBF-1: a person's decision ended the wait"; or because the wait's deadline passed, or the pull request it was for was opened or merged, and its relation is still in the tracker (HEY-557). Null when
 * the run has no such blocker, and for a run that is not queued, whose blockers no longer decide anything. It is no wait, so it is never part of {@link waitNote}, whose words say what holds a run. PURE.
 * @param entry the run
 */
export function releasedNote(entry: ViewEntry): string | null {
  if (entry.phase !== "queued") return null;
  const lines = sequencedBlockers(entry).map((blocker) => releasedLine(entry, blocker)).filter((line) => line !== null);
  return lines.length === 0 ? null : lines.join("; ");
}

/**
 * What the card says of one blocker that holds nothing although it may not be done: one the planner broke a wait cycle at, or one that will never finish. Null for any other. PURE.
 * @param entry the run
 * @param blocker the ticket the run waits on or stacks on
 */
function releasedLine(entry: ViewEntry, blocker: ViewBlocker): string | null {
  const broken = isStoppedFor(entry, blocker) ? undefined : brokenAt(entry, blocker);
  if (broken?.by === "step") return `Not waiting on ${blocker.key}: ${broken.reason}`;
  if (broken?.by === "decision") return `Not waiting on ${blocker.key}: a person's decision ended the wait`;
  if (broken?.by === "deadline" || broken?.by === "pullRequest") return `Not waiting on ${blocker.key}: ${broken.reason}`;
  if (broken !== undefined) return `Not waiting on ${blocker.key}: the planner broke a wait cycle here (${broken.reason})`;
  if (!doesNeverFinish(blocker.state)) return null;
  return `Not waiting on ${blocker.key}: it was ${blocker.state === "canceled" ? "canceled" : "marked a duplicate"}, so it will never finish`;
}

/** What keeps a run from starting that no other ticket does: a session's answer (`sessionWait`), and the host having no room for it (`fitWait`, HEY-143). PURE. */
const startWaits = ({ sessionWait, fitWait }: ViewEntry): string[] => [sessionWait, fitWait?.wait].filter((wait) => wait !== undefined);

/**
 * What the board says about a queued run held back, or null when none holds it: until its blockers merge, such as "Waits for NBF-1 to merge"; why it
 * cannot stack on one, such as "Waits for NBF-1 to push its branch"; or for a path another run holds, such as "Waits on NBF-1 #12: both touch pool.ts"; or, when nothing else holds it, for the room kept for a round on an open pull request (HEY-450).
 * Blockers the tracker could not give are listed on this run's note alone, since only this run waits on them.
 * A blocker whose run crashed is no wait to merge, so it is said as it is, never as a plain wait.
 * @param entry the run
 * @param entries the board's runs
 */
export function waitNote(entry: ViewEntry, entries: readonly ViewEntry[]): string | null {
  const plan = planWaits(entry);
  const waits = waitsOn(entry, entries);
  const crashed = waits.filter((blocker) => isCrashedBlocker(entry, blocker, entries)).map((blocker) => crashedWait(blocker.key));
  const merging = mergingWaits(entry, waits, entries);
  if (merging.length > 0) return [...plan, `Waits for ${merging.join(", ")} to merge`, ...crashed].join("; ");
  const reasons = [...plan, ...waits.map((blocker) => blockerWait(entry, blocker, entries)), ...overlapReasons(entry, entries)];
  const holding = holdsNote(entry);
  if (holding !== null && reasons.length > 0) reasons.push(holding);
  return reasons.length === 0 ? roundWait(entry, entries) : reasons.join("; ");
}

/** That `entry` waits behind a round of `entries` the board keeps room for (HEY-450), ending with why that round does not fit, or null. PURE. */
function roundWait(entry: ViewEntry, entries: readonly ViewEntry[]): string | null {
  const round = roundKeptFor(entry, entries);
  if (round === null) return null;
  const brief = round.fitWait?.brief ?? "";
  return `Waits behind ${round.ticket.key}'s round on an open pull request${brief.startsWith("needs ") ? `, which ${brief}` : `: ${brief}`}`;
}

function planWaits(entry: ViewEntry): string[] {
  const plan = entry.pathsFailure === undefined ? [] : [`Waits: its plan could not be downloaded (${entry.pathsFailure}); the board asks again ${entry.pathsRetryAt === undefined ? "on every pass" : `at ${retryTime(entry.pathsRetryAt)}`}`];
  const unread = blockersFailureNote(entry);
  if (unread !== null) plan.push(`Waits: ${unread}`);
  plan.push(...startWaits(entry));
  if (entry.competing !== undefined) plan.push(`Two builds compete: ${entry.competing.doing}`);
  if (entry.repoHold !== undefined) plan.push(entry.repoHold.reason);
  if (entry.ciHold !== undefined && entry.ciHold.released !== true) plan.push(entry.ciHold.reason);
  return plan;
}

function mergingWaits(entry: ViewEntry, waits: readonly ViewBlocker[], entries: readonly ViewEntry[]): string[] {
  return waits.filter((blocker) => isWaitingToMerge(entry, blocker) && !isCrashedBlocker(entry, blocker, entries)).map((blocker) => {
    const held = holdReason(entry, blocker, entries);
    return held === null ? blocker.key : `${blocker.key} (${held})`;
  });
}

function overlapReasons(entry: ViewEntry, entries: readonly ViewEntry[]): string[] {
  const overlap = overlapWait(entry, entries);
  const reservation = overlap === null ? reservedBy(entry, entries) : null;
  const reasons: string[] = [];
  if (overlap !== null) reasons.push(`${overlapNote(overlap)}${stillHeld(overlap.key, entries)}`);
  if (reservation !== null) reasons.push(reservationNote(reservation));
  return reasons;
}

/**
 * Why a run waits for one blocker it cannot stack on, as {@link waitNote} says it: a blocker that holds for its live run, its partial merge or an unread body says which,
 * such as "Waits for NBF-1 (running)". A blocker whose pull requests merged and are all read holds nothing ({@link isDoneFor}). PURE.
 * @param entry the run
 * @param blocker the ticket the run waits on or stacks on
 * @param entries the board's runs
 */
function blockerWait(entry: ViewEntry, blocker: ViewBlocker, entries: readonly ViewEntry[]): string {
  if (isStoppedFor(entry, blocker)) return `Waits for ${blocker.key} to ${awaitedWords(entry, blocker.key)}${deadlineWords(entry)}: its worker waits on it`;
  if (isCrashedBlocker(entry, blocker, entries)) return crashedWait(blocker.key);
  if (buildableBase(entry, blocker, entries) !== null) return stackDepthWait(blocker, entries) ?? `Waits for ${blocker.key} to merge: a run builds on one unmerged branch at a time`;
  const pushStep = pushStepWait(blocker, entries);
  if (pushStep !== null) return pushStep;
  const held = holdReason(entry, blocker, entries);
  if (held !== null) return `Waits for ${blocker.key} (${held})`;
  if (repositoryOf(entry) === null) return `Waits for ${blocker.key}: no repository is planned for this ticket, so it cannot stack`;
  return `Waits for ${blocker.key} to push its branch`;
}

/** What a stopped run's worker waits for of ticket `key`, after "to": done, or a pull request opened or merged, as its `stoppedForBlocker` says (HEY-557). PURE. */
function awaitedWords({ stoppedForBlocker }: ViewEntry, key: string): string {
  const until = stoppedForBlocker?.pullWaits?.[key]?.until;
  return until === undefined ? "be done" : `${until === "opened" ? "open" : "merge"} a pull request`;
}

/** `, or until 22:05Z` for a stopped run whose worker gave a deadline, with the date when it is another day than the one the wait began on (HEY-557), read from its `stoppedForBlocker`; empty with none. PURE. */
function deadlineWords({ stoppedForBlocker }: ViewEntry): string {
  if (stoppedForBlocker?.until === undefined) return "";
  const [day, time] = new Date(stoppedForBlocker.until).toISOString().split("T", 2);
  const date = new Date(stoppedForBlocker.at).toISOString().startsWith(day) ? "" : `${day} `;
  return `, or until ${date}${time.slice(0, 5)}Z`;
}

/** Why the run `key` of `entries`, which holds a queued run up, still holds the file (HEY-595), as the end of its wait line. PURE. */
function stillHeld(key: string, entries: readonly ViewEntry[]): string {
  const holder = entries.find(({ ticket }) => ticket.key === key);
  return holder === undefined ? "" : `; still held: ${stillHeldWhy(holder)}`;
}

/**
 * Why a queued run waits for an overlap: the run, its pull request's number when it has one, and every path both touch, such as "Waits for NBF-1 to push its branch: both touch pool.ts, server.ts" (an overlap is stacked on once the other run has a branch); or while the run's files are not read yet, or because one of the two claims its whole repository. When every overlap is a directory claim and no file is shared, it adds whose directory to narrow, such as "a folder claim, not a shared file: narrow NBF-1's `src/` in its plan" A run waits on an overlap only while there is no branch to stack on: the run it overlaps has pushed none, and has no pull request. PURE.
 * @param overlap the overlap the run waits on
 */
function overlapNote(overlap: OverlapWait): string {
  const pull = overlap.pull === null ? "" : ` #${overlap.pull}`;
  const lead = overlap.unpushed === true ? `Waits for ${overlap.key}${pull} to push its branch` : `Waits on ${overlap.key}${pull}`;
  if (overlap.repoWide !== undefined) return `${lead}: same repository, files not known`;
  if (overlap.path === null) return `${lead}: its changed files are not read yet`;
  const both = `${lead}: both touch ${named(overlap.overlaps.map(({ path }) => path))}`;
  const narrow = foldersToNarrow(overlap.overlaps);
  return narrow === null ? both : `${both}; a folder claim, not a shared file: narrow ${narrow.join(" and ")} in ${narrow.length === 1 ? "its plan" : "their plans"}`;
}

/** The most paths a card's wait line names; a hold over more says how many it leaves out. */
const MAX_PATHS_NAMED = 5;

/**
 * The paths as the wait line lists them: the first {@link MAX_PATHS_NAMED}, then how many more there are. PURE.
 * @param paths the paths the overlap touches
 */
export const named = (paths: readonly string[]): string =>
  (paths.length <= MAX_PATHS_NAMED ? paths : [...paths.slice(0, MAX_PATHS_NAMED), `and ${paths.length - MAX_PATHS_NAMED} more`]).join(", ");

/**
 * Whose directory claims to narrow, as "A11-196's `ui/test/`, `ui/captures/`" for each run, when every overlap is a directory claim; null when a file is shared for real. PURE.
 * @param overlaps the overlaps of the wait, each with its path and folder
 */
function foldersToNarrow(overlaps: OverlapWait["overlaps"]): string[] | null {
  if (overlaps.some(({ folderOf }) => folderOf === null)) return null;
  const foldersOf = new Map<string, Set<string>>();
  for (const { folderOf, folder } of overlaps) {
    if (folderOf !== null && folder !== null) foldersOf.set(folderOf, (foldersOf.get(folderOf) ?? new Set()).add(`\`${folder}\``));
  }
  return [...foldersOf].map(([key, folders]) => `${key}'s ${[...folders].join(", ")}`);
}
