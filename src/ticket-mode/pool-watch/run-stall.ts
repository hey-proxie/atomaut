/** A working run's idle clock, its stall note, the reads of its declared wait, and its background work, as one pass sees them. */
// @ts-check

import { log, runMembers, runPlace, updateEach } from "../pool/pool-state.ts";
import { watchWorking } from "../queue/queue-transitions.ts";
import { BACKGROUND_GONE, BACKGROUND_GONE_MS } from "../queue/queue-entries-and-outcomes.ts";
import type { Entry, WorkingNote } from "../queue/queue-entries-and-outcomes.ts";
import { deadlineOf } from "../wait-on/wait-note.ts";
import { sessionResultsFrom } from "../session-asks/session-answers.ts";
import { fleetJobStatusVia, fleetLeasesVia } from "../wait-on/wait-read.ts";
import { judgedWait, pollWhenDue } from "../wait-on/wait-watch.ts";
import { FLEET_COMMAND_HINT, isSpawnFailure } from "../wait-on/wait-text.ts";
import { subjectOf, isReadingFleetClient } from "../wait-on/wait-types.ts";
import { isBackgroundShown } from "../background-work/background-work.ts";
import { transcriptBackground } from "../background-work/transcript-background.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { promptBackgroundGone, wakeWorker } from "./run-wake.ts";
import { HERDR_READ_MS } from "./herdr-listing.ts";
import type { Background } from "../queue/queue-entries-and-outcomes.types.ts";
import { isStoppedWorking } from "./run-state.ts";
import type { StallNotes, BackgroundInput, WokenMark, UnreadableSaid } from "./run-stall.types.ts";
import type { WaitSeams } from "../wait-on/wait-read.types.ts";


/**
 * Move a working run's idle clock on `seen`, and log once when the run is first marked stalled. A run that declared the events it waits on has them read, off the tick, while it is idle (A11-245); when the board first
 * judges the wait over, or past its deadline, the note's `woke` says so, and the worker is prompted once. Nothing is ended and no key is sent.
 * The time is read once for every ticket of a batch, so a wake they share carries the same `at` on each.
 * @param context the pool
 * @param entry the run as the queue holds it
 * @param seen the pane's status as it was read
 */
export async function watchStall(context: PoolContext, entry: Entry, seen: string): Promise<void> {
  const { now, stallMs, waitPolls } = context;
  const { name } = runPlace(context, entry);
  const before = workingNoteOf(context, entry);
  const wasResumed = before?.resumed === true;
  const background = await backgroundForStall(context, { entry, seen, before });
  if (before !== undefined && isStoppedWorking(seen)) pollWhenDue(waitPolls, name, { note: before, clock: now, seams: waitSeamsOf(context, entry, before), say: (wait, why) => log(unreadableLine({ who: entry.batch ?? entry.ticket.key, wait, why, until: deadlineOf(before) })) });
  const judged = before === undefined ? null : judgedWait(waitPolls, name, before);
  const at = now();
  updateEach(context, runMembers(context, entry), (queue, member) => watchWorking(queue, member, { status: seen, now: at, stallMs, background, judged }));
  await sayStallNotes(context, { entry, before, note: workingNoteOf(context, entry), wasResumed, judged });
}

function workingNoteOf(context: PoolContext, entry: Entry): WorkingNote | undefined {
  return context.store.get().entries.find((each) => each.ticket.key === entry.ticket.key)?.working;
}

async function backgroundForStall(context: PoolContext, { entry, seen, before }: BackgroundInput): Promise<Background> {
  if (seen === "working" || before?.waits !== undefined) return null;
  return await runBackground(context, entry);
}

/**
 * What a run's working note's changes say once: first marked stalled, resumed after background work was gone, and woken on its judged wait.
 * @param context the pool
 * @param notes the note before and after the watch, and the reads the changes need
 * @param notes.entry the run as the queue holds it
 * @param notes.before the working note before the watch
 * @param notes.note the working note after the watch
 * @param notes.wasResumed whether the note was already resumed before the watch
 * @param notes.judged the wait's latest completed reading, or null
 */
async function sayStallNotes(context: PoolContext, notes: StallNotes): Promise<void> {
  const { entry, before, note, wasResumed, judged } = notes;
  if (before?.stalled !== true && note?.stalled === true) log(stallLine(entry.batch ?? entry.ticket.key, note, context.settings.stallMinutes));
  if (!wasResumed && note?.resumed === true) await promptBackgroundGone(context, entry);
  if (note !== undefined && isNewWake(before, note)) await wakeWorker(context, { entry, note, woke: note.woke, judged });
}

/** Whether this pass wrote a wake the worker has not been prompted for: the `note` read after the pass has a `woke` its `before` note lacked. A repeat note carries the earlier wake's `woke` (HEY-233), so the wakes are told apart by their `at`, not by `woke` being unset. PURE. */
function isNewWake(before: WorkingNote | undefined, note: WorkingNote): note is WorkingNote & WokenMark {
  return note.woke !== undefined && note.woke.at !== before?.woke?.at;
}

/**
 * The log line of a declared wait the board has failed to read three times in a row (HEY-187): what is wrong, what happens next, and, when the program could not start, which setting to change. The wait still runs to its deadline. PURE.
 * @param said the run (`who`), the item (`wait`) and why it could not be read (`why`), and the deadline (`until`, in milliseconds) the wait still runs to
 */
function unreadableLine(said: UnreadableSaid): string {
  const { who, wait, why, until } = said;
  const hint = isReadingFleetClient(wait) && isSpawnFailure(why) ? `: ${FLEET_COMMAND_HINT}` : "";
  return `${who} cannot read its wait on ${subjectOf(wait)}: ${why}; it will wait to ${new Date(until).toISOString()}${hint}`;
}

/** The log line of a run first marked stalled on its `working` note: which of the reasons stalled it (A11-85, A11-236, A11-245). PURE.
 * @param who the run's name in the log
 * @param note the run's working note
 * @param stallMinutes the minutes idle before a run is marked stalled
 */
function stallLine(who: string, note: WorkingNote, stallMinutes: number): string {
  if (note.stallReason === BACKGROUND_GONE) return `${who} wrote working with no background work running for ${BACKGROUND_GONE_MS / 60_000} minutes, so nothing will wake it: marked stalled, and told once to check its background work: ${note.reason}`;
  if (note.waits !== undefined && note.stallReason !== undefined) return `${who} is stalled on its declared wait (${note.stallReason}): ${note.reason}`;
  if (note.stallReason !== undefined) return `${who} was waiting on background work and has been idle past the end of its wait, with no newer outcome (${note.stallReason}): ${note.reason}`;
  return `${who} has been idle for ${stallMinutes} minutes or more since it wrote working, with no newer outcome: ${note.reason}`;
}

/**
 * What the board reads a run's declared wait with: the code host, the tracker, the `fleet` program and the session's answers, or the seams a test gave. The answers are those given for THIS declaration (the note's `at`) to any
 * ticket of the run, so an answer given for an earlier declaration never finishes a later one (A11-275).
 * @param context the pool
 * @param entry the run as the queue holds it
 * @param note the run's working note
 */
function waitSeamsOf(context: PoolContext, entry: Entry, note: WorkingNote): WaitSeams {
  const { codeHost, source, deps, settings } = context;
  const keys = runMembers(context, entry).map((member) => member.ticket.key);
  return {
    codeHost, source, now: context.now, stuckTold: (key) => note.stuckTold?.includes(key) === true, fleetJobStatus: deps.waitSeams?.fleetJobStatus ?? fleetJobStatusVia({ command: settings.fleetCommand }),
    fleetLeases: deps.waitSeams?.fleetLeases ?? fleetLeasesVia({ command: settings.fleetCommand }), sessionResult: sessionResultsFrom(settings.stateDir, keys, note.at),
    ...(deps.waitSeams?.readTimeoutMs === undefined ? {} : { readTimeoutMs: deps.waitSeams.readTimeoutMs }),
  };
}

/**
 * The background work the run `entry` has, as the board's {@link Background}: what its transcript shows when it has one (`live`, or `over`), else what its pane shows,
 * read through `context`. A transcript is read first because the pane cannot say: a background agent alone leaves no count on the status line. Null when neither can be
 * read, so the thirty-minute rule decides alone. A declared wait ignores it, so `watchStall` does not ask.
 */
async function runBackground(context: PoolContext, entry: Entry): Promise<Background> {
  return (await transcriptBackground(context, entry)) ?? paneBackground(context, entry);
}

/**
 * The background work a run's pane shows: `live` when its status line counts a shell, a Monitor or background tasks, `none` when it counts none (a lone
 * agent included, which the pane cannot show), and null when herdr cannot read the pane.
 * @param context the pool
 * @param entry the run as the queue holds it
 */
async function paneBackground(context: PoolContext, entry: Entry): Promise<Background> {
  return entry.pane === undefined ? null : await paneBackgroundOf(context, entry.pane);
}

async function paneBackgroundOf(context: PoolContext, paneId: string): Promise<Background> {
  const { herdrCall, settings } = context;
  try {
    const pane = await herdrCall(["--session", settings.herdrSession, "pane", "read", paneId, "--source", "visible", "--lines", "6"], HERDR_READ_MS);
    return isBackgroundShown(pane) ? "live" : "none";
  } catch {
    return null;
  }
}
