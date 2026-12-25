/**
 * What a run is told when a boot or a herdr restart ended the background command it waited on (HEY-398): nothing else would wake it. A wait the board reads itself (`waits`: a pull request, a CI run, a fleet job, a
 * ticket, a session ask) outlives the restart and is left alone (`outside-wait.ts`).
 */
import { redactForLog } from "../pane-screen/pane-redact.ts";
import { type PoolContext } from "../pool/pool-context.ts";
import type { RunPlace } from "../pool/pool-paths.types.ts";
import { runMembers, updateEach } from "../pool/pool-state.ts";
import { BACKGROUND_GONE, replace, type Entry, type Queue, type ResumeNote } from "../queue/queue-entries-and-outcomes.ts";
import { logEvent } from "../queue/run-log.ts";
import { noteLostEnvironment } from "./lost-environment.ts";
import type { OwedRun } from "./owed-runs.types.ts";
import { isStillOwed as stillOwed } from "./owed-runs.ts";
import { readRestartRecord, restartsPath } from "./restart-reading.ts";
import { menuAnsweredSince } from "./resume-menu.ts";

/** The restart a resume note carries for a run it wakes. */
type Ended = NonNullable<ResumeNote["restart"]>;

/** The restart to tell the run of `entry` of, or undefined when it `owed` none or no background wait of the run ended with it. PURE. */
export const wakeOf = (entry: Entry, owed: OwedRun | undefined): Ended | undefined =>
  owed !== undefined && waitEnded(entry, owed) ? { by: owed.restart, at: owed.at } : undefined;

/** Whether the run of `entry` waits on a command of its own terminal, noted before the restart `owed` was read for, which therefore ended with it. PURE. */
function waitEnded(entry: Entry, owed: OwedRun): boolean {
  const note = entry.working;
  if (note === undefined || note.waits !== undefined) return false;
  if (note.at >= owed.at || goneBefore(note, owed.at)) return false;
  return note.waitingOn !== undefined || note.waiting === true;
}

/** Whether the board had already found the background work of `note` gone before `at`: a restart then did not end it. PURE. */
const goneBefore = (note: NonNullable<Entry["working"]>, at: number): boolean => note.stallReason === BACKGROUND_GONE && (note.noBackgroundSince ?? at) < at;

/** How long after a restart a working run may still be a restored session loading, or summarising itself: one still working later is at work, and is owed nothing. */
const STILL_LOADING_MS = 10 * 60_000;

/**
 * Whether a run that is working stays `owed` its resume: its background wait ended with the restart, or the board answered its resume menu and has not prompted it since. A restored session can read `working` while
 * it loads, and one that goes idle on its old note afterwards would be left waiting for nothing.
 * @param ctx The pool context.
 * @param entry The run's queue entry.
 * @param owed What the run is owed, when it is.
 */
export const staysOwed = (ctx: PoolContext, entry: Entry, owed: OwedRun | undefined): owed is OwedRun =>
  owed !== undefined && ctx.now() - owed.at < STILL_LOADING_MS && (waitEnded(entry, owed) || menuAnsweredSince(ctx, entry, owed.at));

/** Whether herdr refused the wake a restart still owes the run of `entry` of the pool `ctx`: the restart's own pass tries it again, so the idle watch sends nothing beside it. */
export const wakeStillOwed = (ctx: PoolContext, entry: Entry): boolean => entry.resume?.restart !== undefined && entry.resume.refused !== undefined && isOwed(ctx, entry);

/** Whether a restart still owes the run of `entry` its resume, as the record on disk of the pool `ctx` has it. */
export function isOwed(ctx: PoolContext, entry: Entry): boolean {
  const owed = readRestartRecord(restartsPath(ctx))?.owed?.[entry.ticket.key];
  return owed !== undefined && stillOwed(entry, owed);
}

/** The owed runs whose lost environment a pool has looked for while they worked: a run that stays owed is looked at once, not on every pass. */
const looked = new WeakMap<PoolContext, Set<string>>();

/** {@link noteLostEnvironment} on the pool `ctx` for the run of `entry` at `place`, once for each restart that `owed` it. */
export async function noteWorkingOnce(ctx: PoolContext, { entry, place, owed }: Readonly<{ entry: Entry; place: RunPlace; owed: OwedRun }>): Promise<void> {
  const seen = looked.get(ctx) ?? new Set<string>();
  looked.set(ctx, seen);
  const once = `${place.name}@${owed.at}`;
  if (seen.has(once)) return;
  seen.add(once);
  await noteLostEnvironment(ctx, entry, place);
}

/** The run's log says the board typed `sent` at `at`, and its note that it was told its background work is gone, so the stall watch does not say it again. PURE. */
const woken = (sent: string, at: number) => (queue: Queue, key: string): Queue =>
  replace(logEvent(queue, key, { at, body: { kind: "pane-input", by: "board", sent } }), key, (entry) => (entry.working === undefined ? entry : { ...entry, working: { ...entry.working, resumed: true } }));

/** Records the wake the run of `entry` of the pool `ctx` was just sent, as `prompt`, when its resume `note` is one; any other resume records nothing here. */
export function recordWake(ctx: PoolContext, entry: Entry, { note, prompt }: Readonly<{ note: ResumeNote; prompt: string }>): void {
  if (note.restart === undefined) return;
  updateEach(ctx, runMembers(ctx, entry), woken(redactForLog(`text "${prompt}"`), ctx.now()));
}
