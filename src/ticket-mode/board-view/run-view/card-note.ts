/**
 * The lines of a run's card, in the order the card draws them (PURE).
 *
 * The Runs page draws them (`ui/src/runs/runs-model.ts`) and `atomaut ticket:card` prints them (HEY-15), so a run that cannot ask the board reads the words the person reads. What only the running board holds
 * (a reviewer's live state on a pull request, an update, the machine's publisher) is in the context, and a caller that does not have it leaves those lines out.
 */
import { reviewLinesOf } from "../../queue-view/board-view.ts";
import type { QueueListEntry } from "../../queue-view/queue-view.ts";
import { gaveUpLine } from "../file-holds/file-release.ts";
import { movedLine } from "../file-holds/moved-paths.ts";
import { cutListNote } from "../file-holds/overlap-hold.ts";
import { conflictNote } from "../pull-requests/pull-conflict.ts";
import { overrideNote, providerNote, retargetNote, verdictNote, workingNote } from "../pull-status-and-notes/run-notes.ts";
import { rebaseNote, stackNote } from "../pull-status-and-notes/stack-notes.ts";
import { stackedOn, waitsOn } from "../pull-status-and-notes/status-and-holds.ts";
import { named, releasedNote, waitNote } from "../pull-status-and-notes/waits-text.ts";
import { checkNote, promptNote, queueNote, reasonOf } from "../run-reason.ts";
import { updateLines } from "../run-reason/update-lines.ts";
import { stackedOnItNote, stackWaitNote } from "../steps/stack-wait.ts";
import type { ViewEntry } from "../view-types-and-filters.ts";
import { crashedHoldsNote, crashedRunOf, isCrashedBlocker, isParked } from "../waits/crashed-blockers.ts";
import { criticalPathNote } from "../waits/critical-path.ts";
import { cycleNote } from "../waits/wait-cycles.ts";
import { declaredWaits } from "../waits-on.ts";
import type { CardNoteContext } from "./card-note.types.ts";
import { publishingOffLine } from "./publishing-off.ts";
import { readoptNote } from "./readopt-note.ts";
import { sharedRunNote } from "./run-terminal.ts";
import { settledDecisionsLine } from "./settled-decisions.ts";
import { learnsLine } from "./ticket-change.ts";

/** What joins the lines of a card's note. */
export const NOTE_JOIN = " · ";

/** The words of a parked run. */
const PARKED_LINE = "Still open: answer the agent in its terminal and the run carries on";

/** The lines of the card of `entry` as `context` has the board, with the CI line `ci` (null for none) near their end. PURE. */
export function cardNoteLines(entry: QueueListEntry, context: CardNoteContext, ci: string | null): string[] {
  const lines = [...holdLines(entry, context), ...runLines(entry, context), ...resultLines(entry), ...closingLines(entry, context, ci)];
  return lines.filter((line): line is string => ![null, ""].includes(line));
}

/** What holds the run `entry`, or what it holds, on the queue of `context`. PURE. */
function holdLines(entry: QueueListEntry, context: CardNoteContext): (string | null)[] {
  const { entries } = context.queue;
  return [
    promptNote(entry), sharedRunNote(entry, entries), waitsOnLine(entry, entries), stackedLine(entry, entries), stackWaitNote(entry, entries), stackedOnItNote(entry, entries),
    rebaseNote(entry), waitNote(entry, entries), gaveUpLine(entry, entries, named), releasedNote(entry), crashedHoldsNote(entry, waitingOnCrashed(entry.ticket.key, entries), context.now), cycleNote(entry, entries),
  ];
}

/** The blockers the run `entry` waits on among `entries`, each with its state, or null when it waits on none. PURE. */
export function waitsOnLine(entry: ViewEntry, entries: readonly ViewEntry[]): string | null {
  const named = waitsOn(entry, entries).map((blocker) => `${blocker.key} (${isCrashedBlocker(entry, blocker, entries) ? "crashed" : blocker.status})`);
  return named.length > 0 ? `Waits on ${named.join(", ")}` : null;
}

/** What the run `entry` is stacked on among `entries`, or null when on nothing. PURE. */
function stackedLine(entry: QueueListEntry, entries: readonly ViewEntry[]): string | null {
  const stacked = stackedOn(entry, entries);
  return stacked.length > 0 ? stackNote(stacked, entry.overlapStack) : null;
}

/** The keys of the tickets a crashed run's card names: the queued and the running ones that wait on the crash of ticket `key`, or none when its run is not a crashed one, as `entries` has them. PURE. */
export function waitingOnCrashed(key: string, entries: readonly ViewEntry[]): string[] {
  if (crashedRunOf(key, entries) === null) return [];
  return [...new Set([...queuedOnCrashed(key, entries), ...declaredWaiters(key, entries)])];
}

/** The keys of the queued tickets of `entries` that wait on a crashed run of ticket `key`, or none when the run is not a crashed one (A11-399). A ticket whose blocker `key` will never finish (canceled, a duplicate: it holds nothing, A11-497) or that its worker stopped for does not wait on the crash. PURE. */
function queuedOnCrashed(key: string, entries: readonly ViewEntry[]): string[] {
  const doesWait = (other: ViewEntry): boolean => waitsOn(other, entries).some((blocker) => blocker.key === key && isCrashedBlocker(other, blocker, entries));
  return entries.filter((other) => other.phase === "queued" && doesWait(other)).map((other) => other.ticket.key);
}

/** The keys of the starting or running tickets of `entries` whose worker declared a wait on ticket `key` (HEY-666). PURE. */
export function declaredWaiters(key: string, entries: readonly ViewEntry[]): string[] {
  const declared = declaredWaits(entries);
  return entries.filter((other) => other.phase !== "queued" && (declared.get(other.ticket.key) ?? []).includes(key)).map((other) => other.ticket.key);
}

/** What the board did with the run `entry` and why it stands where it does, as `context` has the board. PURE. */
function runLines(entry: QueueListEntry, context: CardNoteContext): (string | null)[] {
  const { queue, publisher, now } = context;
  const update = queue.update ? { note: queue.update.note, instanceVersion: queue.update.version } : undefined;
  return [
    publishingOffLine(entry, queue, publisher), providerNote(entry), entry.sessionNote ?? null, readoptNote(entry), overrideNote(entry), cutListNote(entry, queue.entries), movedLine(entry),
    reasonOf(entry, now).line, settledDecisionsLine(entry), learnsLine(entry), ...updateLines(entry, update), ...reviewLinesOf(entry, queue.pulls ?? {}),
  ];
}

/** What the outcome of the run `entry` left and what its pull requests met since. PURE. */
function resultLines(entry: QueueListEntry): (string | null)[] {
  const { outcome } = entry;
  const edit = outcome !== undefined && "edit" in outcome ? outcome.edit : undefined;
  return [
    ...(outcome?.kind === "done" ? outcome.evidence : []), edit === undefined ? null : `Proposed edit to the ticket: ${edit.why}`,
    verdictNote(entry), retargetNote(entry), checkNote(entry), queueNote(entry), conflictNote(entry),
  ];
}

/** The last lines of the card of `entry` as `context` has the board: its place on the critical path, the CI line `ci`, and what asks to be looked at. PURE. */
function closingLines(entry: QueueListEntry, context: CardNoteContext, ci: string | null): (string | null)[] {
  const stalled = workingNote(entry, context.now);
  return [criticalPathNote(entry, context.queue.entries), ci, stalled?.stalled === true ? stalled.text : null, isParked(entry) ? PARKED_LINE : null];
}
