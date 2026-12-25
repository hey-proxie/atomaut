/**
 * What a run is told when a boot or a herdr restart ended the background command it waited on (HEY-398): nothing else would wake it. A wait the board reads itself (`waits`: a pull request, a CI run, a fleet job, a
 * ticket, a session ask) outlives the restart and is left alone (`outside-wait.ts`).
 */
import { redactForLog } from "../pane-screen/pane-redact.ts";
import { type PoolContext } from "../pool/pool-context.ts";
import { runMembers, updateEach } from "../pool/pool-state.ts";
import { BACKGROUND_GONE, replace, type Entry, type Queue } from "../queue/queue-entries-and-outcomes.ts";
import { logEvent } from "../queue/run-log.ts";
import { noteLostEnvironment } from "./lost-environment.ts";
import type { OwedRun } from "./owed-runs.types.ts";
import { isStillOwed as stillOwed } from "./owed-runs.ts";
import { readRestartRecord, restartsPath } from "./restart-reading.ts";
import { menuAnsweredSince } from "./resume-menu.ts";
import type { OwedRunPlace, RestartEnd, WakeNote } from "./restart-wake.types.ts";

/** The restart to tell the run of `entry` of, or undefined when it `owed` none or no background wait of the run ended with it. PURE. */
export const wakeOf = (entry: Entry, owed: OwedRun | undefined): RestartEnd | undefined =>
  owed !== undefined && waitEnded(entry, owed) ? { by: owed.restart, at: owed.at } : undefined;

/** Whether the run of `entry` waits on a command of its own terminal, noted before the restart `owed` was read for, which therefore ended with it. PURE. */
function waitEnded(entry: Entry, owed: OwedRun): boolean {
  const note = entry.working;
  if (note === undefined || note.waits !== undefined) return false;
  return !(note.at >= owed.at || goneBefore(note, owed.at)) && (note.waitingOn !== undefined || note.waiting === true);
}

/** Whether the board had already found the background work of `note` gone before `at`: a restart then did not end it. PURE. */
// eslint-disable-next-line unicorn/consistent-boolean-name -- a function is named for what it reports, and its question word is only for variables
const goneBefore = (note: NonNullable<Entry["working"]>, at: number): boolean => note.stallReason === BACKGROUND_GONE && (note.noBackgroundSince ?? at) < at;

/** How long after a restart a working run may still be a restored session loading, or summarising itself: one still working later is at work, and is owed nothing. */
const STILL_LOADING_MS = 10 * 60_000;

/**
 * Whether a run that is working stays `owed` its resume: its background wait ended with the restart, or the board answered its resume menu and has not prompted it since. A restored session can read `working` while
 * it loads, and one that goes idle on its old note afterwards would be left waiting for nothing.
 * @param context The pool context.
 * @param entry The run's queue entry.
 * @param owed What the run is owed, when it is.
 */
// eslint-disable-next-line unicorn/consistent-boolean-name -- a function is named for what it reports, and its question word is only for variables
export const staysOwed = (context: PoolContext, entry: Entry, owed: OwedRun | undefined): owed is OwedRun =>
  owed !== undefined && context.now() - owed.at < STILL_LOADING_MS && (waitEnded(entry, owed) || menuAnsweredSince(context, entry, owed.at));

/** Whether herdr refused the wake a restart still owes the run of `entry` of the pool `context`: the restart's own pass tries it again, so the idle watch sends nothing beside it. */
// eslint-disable-next-line unicorn/consistent-boolean-name -- a function is named for what it reports, and its question word is only for variables
export const wakeStillOwed = (context: PoolContext, entry: Entry): boolean => entry.resume?.restart !== undefined && entry.resume.refused !== undefined && isOwed(context, entry);

/** Whether a restart still owes the run of `entry` its resume, as the record on disk of the pool `context` has it. */
export function isOwed(context: PoolContext, entry: Entry): boolean {
  const owed = readRestartRecord(restartsPath(context))?.owed?.[entry.ticket.key];
  return owed !== undefined && stillOwed(entry, owed);
}

/** The owed runs whose lost environment a pool has looked for while they worked: a run that stays owed is looked at once, not on every pass. */
const looked = new WeakMap<PoolContext, Set<string>>();

/** {@link noteLostEnvironment} on the pool `context` for the run of `entry` at `place`, once for each restart that `owed` it. */
export async function noteWorkingOnce(context: PoolContext, { entry, place, owed }: OwedRunPlace): Promise<void> {
  const seen = looked.get(context) ?? new Set<string>();
  looked.set(context, seen);
  const once = `${place.name}@${owed.at}`;
  if (seen.has(once)) return;
  seen.add(once);
  await noteLostEnvironment(context, entry, place);
}

/** The run's log says the board typed `sent` at `at`, and its note that it was told its background work is gone, so the stall watch does not say it again. PURE. */
const woken = (sent: string, at: number) => (queue: Queue, key: string): Queue =>
  replace(logEvent(queue, key, { at, body: { kind: "pane-input", by: "board", sent } }), key, (entry) => (entry.working === undefined ? entry : { ...entry, working: { ...entry.working, resumed: true } }));

/** Records the wake the run of `entry` of the pool `context` was just sent, as `prompt`, when its resume `note` is one; any other resume records nothing here. */
export function recordWake(context: PoolContext, entry: Entry, { note, prompt }: WakeNote): void {
  if (note.restart === undefined) return;
  updateEach(context, runMembers(context, entry), woken(redactForLog(`text "${prompt}"`), context.now()));
}
