/** A working run's idle clock, its stall note, the reads of its declared wait, and its background work, as one pass sees them. */
// @ts-check

import { isBackgroundShown } from "../../background-work/background-work.ts";
import { transcriptBackground } from "../../background-work/transcript-background.ts";
import { ciSinceOf } from "../../ci-spend/view.ts";
import { holderOfFile } from "../../file-release/holder.ts";
import { boxAsksOf, judgedForFilled } from "../../filled-tickets/box-ask.ts";
import { filledRunsOf } from "../../filled-tickets/filled.ts";
import type { PoolContext } from "../../pool/pool-context.types.ts";
import { log, runMembers, runPlace, updateEach } from "../../pool/pool-state.ts";
import { underWay } from "../../pool/work-under-way.ts";
import type { Entry, WorkingNote } from "../../queue/queue-entries-and-outcomes.ts";
import { BACKGROUND_GONE, BACKGROUND_GONE_MS } from "../../queue/queue-entries-and-outcomes.ts";
import type { Background } from "../../queue/queue-entries-and-outcomes.types.ts";
import { watchWorking } from "../../queue/queue-transitions/working-note.ts";
import { sessionResultsFrom } from "../../session-asks/session-answers.ts";
import { keptByOthers } from "../../wait-on/box-wait.ts";
import type { Wait } from "../../wait-on/index.types.ts";
import { deadlineOf } from "../../wait-on/wait-note.ts";
import type { WaitSeams } from "../../wait-on/wait-read.types.ts";
import { FLEET_COMMAND_HINT, isSpawnFailure } from "../../wait-on/wait-text.ts";
import { isReadingFleetClient, subjectOf, waitKey } from "../../wait-on/wait-types.ts";
import type { Judged } from "../../wait-on/wait-verdict.types.ts";
import { judgedWait, judgedWithKept, pollWhenDue } from "../../wait-on/wait-watch.ts";
import { HERDR_READ_MS } from "../herdr-listing.ts";
import { isStoppedWorking } from "../run-state.ts";
import type { BackgroundInput, JudgedForRun, StallNotes, UnreadableSaid, WokenMark } from "./run-stall.types.ts";
import { promptBackgroundGone, wakeWorker } from "./run-wake.ts";


/**
 * Move a working run's idle clock on `seen`, and log once when the run is first marked stalled. A run that declared the events it waits on has them read, off the tick, while it is idle (A11-245); when the board first
 * judges the wait over, or past its deadline, the note's `woke` says so, and the worker is prompted once. Nothing is ended and no key is sent.
 * The time is read once for every ticket of a batch, so a wake they share carries the same `at` on each.
 * @param context the pool
 * @param entry the run as the queue holds it
 * @param seen the pane's status as it was read
 */
export async function watchStall(context: PoolContext, entry: Entry, seen: string): Promise<void> {
  const { now, stallMs } = context;
  const { name } = runPlace(context, entry);
  const before = workingNoteOf(context, entry);
  const background = await backgroundForStall(context, { entry, seen, before });
  if (before !== undefined && isStoppedWorking(seen)) readDeclaredWait(context, entry, before);
  const at = now();
  const members = runMembers(context, entry);
  const judged = before === undefined ? null : judgedForRun(context, { name, note: before, members, at });
  updateEach(context, members, (queue, member) => watchWorking(queue, member, { status: seen, now: at, stallMs, judged, ...(background !== null && { background }) }));
  await sayStallNotes(context, { entry, before, note: workingNoteOf(context, entry), judged });
}

/**
 * Starts the read of the wait `note` declares when one is due, off the tick, and holds it as work the pool has under way.
 * @param context the pool
 * @param entry the run that declared the wait
 * @param note its working note
 */
function readDeclaredWait(context: PoolContext, entry: Entry, note: WorkingNote): void {
  const { waitPolls, now } = context;
  const { name } = runPlace(context, entry);
  const who = entry.batch ?? entry.ticket.key;
  const read = pollWhenDue(waitPolls, name, { note, clock: now, seams: waitSeamsOf(context, entry, note), say: (wait, why) => log(unreadableLine({ who, wait, why, until: deadlineOf(note) })) });
  if (read !== undefined) void underWay(context, `${who}: the read of its declared wait`, read);
}

/**
 * The latest reading of a run's wait, judged with the boxes other running runs were given taken away, and for a filled run those a person's waiting run could use (HEY-572). Nothing may be awaited between this and the queue update that records the wake, or two runs get one box.
 * @param context the pool
 * @param wanted the run's name, its working note, its tickets and the time
 * @param wanted.name the run's herdr name
 * @param wanted.note the run's working note
 * @param wanted.members the run's tickets
 * @param wanted.at the time now, in ms
 */
function judgedForRun(context: PoolContext, { name, note, members, at }: JudgedForRun): Judged | null {
  const queue = context.store.get();
  const given = keptByOthers(queue.entries, members.map((member) => member.ticket.key), at);
  const judged = judgedWait(context.waitPolls, name, note);
  const isFilled = filledRunsOf(queue);
  if (judged === null || !isFilled(members[0])) return judgedWithKept(judged, given, at);
  const asks = boxAsksOf(queue.entries, isFilled, (entry, job) => isReadAsOver(context, entry, job));
  return judgedForFilled(judged, { given, asks, at });
}

/** Whether the latest read of `entry`'s wait, as `context` holds it, found the item `job` ended, well or not. */
function isReadAsOver(context: PoolContext, entry: Entry, job: Wait): boolean {
  if (entry.working === undefined) return false;
  const readings = judgedWait(context.waitPolls, runPlace(context, entry).name, entry.working)?.readings ?? [];
  return readings.some((reading) => waitKey(reading.wait) === waitKey(job) && (reading.status === "finished" || reading.status === "failed"));
}

function workingNoteOf(context: PoolContext, entry: Entry): WorkingNote | undefined {
  return context.store.get().entries.find((each) => each.ticket.key === entry.ticket.key)?.working;
}

async function backgroundForStall(context: PoolContext, { entry, seen, before }: BackgroundInput): Promise<Background | null> {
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
 * @param notes.judged the wait's latest completed reading, or null
 */
async function sayStallNotes(context: PoolContext, notes: StallNotes): Promise<void> {
  const { entry, before, note, judged } = notes;
  const wasResumed = before?.resumed === true;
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
 * What the board reads a run's declared wait with: the code host, the tracker, the `fleet` program and the session's answers, or the seams a test gave. The answers are those given to any ticket of the run for THIS declaration
 * (the note's `at`), and those the worker has not been told (HEY-405): one it has been told never finishes a later declaration (A11-275).
 * @param context the pool
 * @param entry the run as the queue holds it
 * @param note the run's working note
 */
function waitSeamsOf(context: PoolContext, entry: Entry, note: WorkingNote): WaitSeams {
  const { codeHost, source, deps, settings, fleetReads } = context;
  const keys = runMembers(context, entry).map((member) => member.ticket.key);
  return {
    codeHost, source, now: context.now, ownKeys: keys, fileHolder: (path) => holderOfFile(runMembers(context, entry), path), stuckTold: (key) => note.stuckTold?.includes(key) === true, ...fleetReads,
    sessionResult: sessionResultsFrom(settings.stateDir, keys, { at: note.at, since: ciSinceOf(entry) }),
    ...(deps.waitSeams?.readTimeoutMs !== undefined && { readTimeoutMs: deps.waitSeams.readTimeoutMs }),
  };
}

/**
 * The background work the run `entry` has, as the board's {@link Background}: what its transcript shows when it has one (`live`, or `over`), else what its pane shows,
 * read through `context`. A transcript is read first because the pane cannot say: a background agent alone leaves no count on the status line. Unreadable when neither can be
 * read, so the thirty-minute rule decides alone. A declared wait ignores it, so `watchStall` does not ask.
 */
async function runBackground(context: PoolContext, entry: Entry): Promise<Background> {
  return (await transcriptBackground(context, entry)) ?? paneBackground(context, entry);
}

/**
 * The background work a run's pane shows: `live` when its status line counts a shell, a Monitor or background tasks, `none` when it counts none (a lone
 * agent included, which the pane cannot show), and unreadable when herdr cannot read the pane.
 * @param context the pool
 * @param entry the run as the queue holds it
 */
async function paneBackground(context: PoolContext, entry: Entry): Promise<Background> {
  return entry.pane === undefined ? { unreadable: "the run has no pane" } : await paneBackgroundOf(context, entry.pane);
}

async function paneBackgroundOf(context: PoolContext, paneId: string): Promise<Background> {
  const { herdrCall, settings } = context;
  try {
    const pane = await herdrCall(["--session", settings.herdrSession, "pane", "read", paneId, "--source", "visible", "--lines", "6"], HERDR_READ_MS);
    return isBackgroundShown(pane) ? "live" : "none";
  } catch {
    return { unreadable: "herdr cannot read the pane" };
  }
}
