/**
 * HEY-447: a run that only waits holds no slot. The pass that runs each idle worker's clock marks its note ({@link withSlotMark}), and `slotsHeld` leaves a marked run out, so the count needs no clock. It imports types only, because the browser loads it too. PURE.
 */
import type { Entry, WorkingNote } from "../queue-entries-and-outcomes.ts";
import type { MarkedRun } from "./slot-free-wait.types.ts";

/** How long a waiting run's agent is idle before its slot is free: it must be more than this. */
export const SLOT_FREED_AFTER_MS = 10 * 60_000;

/**
 * Whether `run`'s note carries the mark: it waits, and holds no slot.
 * @param run the run, from the queue or from the list
 */
export const isSlotFree = (run: MarkedRun): boolean => run.working?.slotFreedAt !== undefined;

/**
 * `entry` with the mark on its note set or dropped as it stands at `now`. It is set while the run is running, its note declares what it waits on (events or words), the note is inside its wait and not yet woken, no dialog is open
 * and the agent has been idle for more than {@link SLOT_FREED_AFTER_MS}. A stalled, woken or plain run holds its slot.
 * @param entry the run, with the note this pass wrote
 * @param now the time of the pass
 */
export function withSlotMark(entry: Entry, now: number): Entry {
  const note = entry.working;
  if (note === undefined) return entry;
  if (!isOnlyWaiting(entry, note, now)) return withoutSlotMark(entry);
  return { ...entry, working: { ...note, slotFreedAt: note.slotFreedAt ?? now } };
}

/**
 * `entry` with no mark: it holds a slot again.
 * @param entry the run
 */
export function withoutSlotMark(entry: Entry): Entry {
  if (entry.working?.slotFreedAt === undefined) return entry;
  return { ...entry, working: { ...entry.working, slotFreedAt: undefined } };
}

/**
 * `entry` whose agent was seen working or at a dialog, which is not idle: a note that declares a wait loses its mark and its idle clock, so the 10 minutes are counted again from the next time it is seen idle.
 * @param entry the run
 */
export function restartSlotClock(entry: Entry): Entry {
  const note = entry.working;
  if (note === undefined || !hasDeclaredWait(note)) return entry;
  return { ...entry, working: { ...note, idleSince: undefined, slotFreedAt: undefined } };
}

/** Whether `note` declares what its run waits on, as events or in words. PURE. */
const hasDeclaredWait = (note: WorkingNote): boolean => note.waits !== undefined || note.waitingOn !== undefined;

function isOnlyWaiting(entry: Entry, note: WorkingNote, now: number): boolean {
  const isInWait = note.waiting === true && note.woke === undefined;
  const isIdleLongEnough = note.idleSince !== undefined && now - note.idleSince > SLOT_FREED_AFTER_MS;
  return entry.phase === "running" && entry.waiting !== true && hasDeclaredWait(note) && isInWait && isIdleLongEnough;
}
