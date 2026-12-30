// @ts-check
/** The `working` note of a running run: what its worker says it waits on, and what the board marks on it while the agent sits idle. */
import { isUnreadable } from "../../../lib/unreadable.ts";
import { withoutKeys } from "../../../lib/values/without-keys.ts";
import { declaredMark, repeatOf, undeclaredMark } from "../../wait-on/wait-note.ts";
import type { Entry, Queue, WorkingNote } from "../queue-entries-and-outcomes.ts";
import { BACKGROUND_GONE, BACKGROUND_GONE_MS, replace } from "../queue-entries-and-outcomes.ts";
import type { Background } from "../queue-entries-and-outcomes.types.ts";
import type { WatchedNow, WatchOptions, WatchTiming, WorkingNoteOptions, WorkingNoteWait } from "../queue-transitions.types.ts";
import { withSlotMark } from "../waits/slot-free-wait.ts";

/** The background work of a watch that was told of none read. */
const UNREAD_BACKGROUND = { unreadable: "neither the transcript nor the pane was read" };

/**
 * A running run's worker wrote a `working` outcome at `at`: record its reason, and the job or declared events and the time it gave in `wait`, as the run's latest note, with its agent idle since `now`, and keep
 * the run running. A note no newer than the one recorded changes nothing, so the stall clock is not reset by reading the same file again. A run
 * that is not running is left alone: a `working` outcome never ends, parks or revives one. A declared wait that only repeats the one the worker was just woken from is marked a repeat (see {@link repeatOf}).
 * @param queue the board's queue
 * @param key the ticket of the run
 * @param options the worker's reason for working, when the outcome was written, when the note is read, and what the run waits on
 * @param options.reason the worker's reason for working
 * @param options.at the time the outcome was written
 * @param options.now the time the note is read
 * @param options.wait what the run waits on: the job or events it names, the time it waits until
 */
export function noteWorking(queue: Queue, key: string, { reason, at, now, wait = {} }: WorkingNoteOptions): Queue {
  return replace(queue, key, (entry) => {
    const isNothingNoted = entry.phase !== "running" || (entry.working !== undefined && at <= entry.working.at);
    if (isNothingNoted) return entry;
    return { ...entry, working: workingNoteOf(entry, { reason, at, now, wait }) };
  });
}

function workingNoteOf(entry: Entry, { reason, at, now, wait }: WorkingNoteWait): WorkingNote {
  const { waitingOn, waits, until } = wait;
  return {
    reason, at, idleSince: now,
    ...(waitingOn !== undefined && { waitingOn }), ...(waits !== undefined && { waits }), ...(until !== undefined && { until }),
    ...(entry.working?.resumed === true && { resumed: true }),
    ...(entry.working?.fed !== undefined && { fed: entry.working.fed }),
    ...(entry.working?.stuckTold !== undefined && { stuckTold: entry.working.stuckTold }),
    ...(entry.working?.boxesGiven !== undefined && { boxesGiven: entry.working.boxesGiven }),
    ...repeatOf(entry.working, waits),
  };
}

/**
 * What herdr says a running run with a working note is doing, at `now`. Working clears the idle clock and the stall: its background work woke it.
 * Idle or done starts the clock when it is not running already, and marks the run stalled once it has run for `stallMs`. Any other status, and a
 * run with no note, changes nothing. `background` is what the board reads of the run's background work, which an idle run with no work to wake it
 * reaches within {@link BACKGROUND_GONE_MS} (see {@link backgroundMark}); the default is a run whose transcript and pane cannot be read.
 *
 * A run that waits on background work (live, or a job named in its note) is not on that clock: see {@link undeclaredMark}. A run whose transcript
 * shows its background work `over` is the exception, even with a job named: once {@link BACKGROUND_GONE_MS} has passed it is stalled, not waiting,
 * because work that has ended wakes nobody. A job named with only a pane that counts none keeps waiting until its deadline, since the pane may be blind to an agent.
 * A run whose note declared the events it waits on is judged from `judged`, the latest reading of them, and ignores its pane: see {@link declaredMark}.
 * @param queue the board's queue
 * @param key the ticket of the run
 * @param options what herdr reports, when the reading is taken, and how the run's background work and declared events read
 * @param options.status the status herdr reports for the agent
 * @param options.now the time of the reading
 * @param options.stallMs how long an idle run may run before it is marked stalled
 * @param options.background what the board reads of the run's background work, or why neither its transcript nor its pane can be read
 * @param options.judged the latest reading of the events the run's note declared, or null
 */
export function watchWorking(queue: Queue, key: string, { status, now, stallMs, background = UNREAD_BACKGROUND, judged }: WatchOptions): Queue {
  return replace(queue, key, (entry) => withSlotMark(watchedEntry(entry, { status, now, stallMs, background, judged }), now));
}

function watchedEntry(entry: Entry, { status, now, stallMs, background, judged }: WatchedNow): Entry {
  const note = entry.working;
  if (note === undefined || entry.phase !== "running") return entry;
  if (status === "working") {
    const awake = withoutKeys(note, "idleSince", "stalled", "stallReason", "noBackgroundSince", "waiting");
    return { ...entry, working: awake };
  }
  if (status !== "idle" && status !== "done") return entry;
  return idleWatchedEntry(entry, note, { now, stallMs, background, judged });
}

function idleWatchedEntry(entry: Entry, note: WorkingNote, { now, stallMs, background, judged }: WatchTiming): Entry {
  const idleSince = note.idleSince ?? now;
  if (note.waits !== undefined) return { ...entry, working: declaredMark({ ...note, idleSince }, now, { stallMs, judged }) };
  const marked = backgroundMark({ ...note, idleSince }, background, now);
  if (background === "over" && marked.stallReason === BACKGROUND_GONE) return { ...entry, working: withoutKeys(marked, "waiting") };
  if (background === "live" || note.waitingOn !== undefined) return { ...entry, working: undeclaredMark(marked, now, stallMs) };
  const plain = withoutKeys(marked, "waiting");
  return { ...entry, working: { ...plain, ...(now - idleSince >= stallMs && { stalled: true }) } };
}

/**
 * The background mark of an idle run's note, at `now`: `live` clears the mark, since work that runs wakes the worker; `none` and `over` start its clock, and once
 * the clock has run for {@link BACKGROUND_GONE_MS} mark the run stalled with {@link BACKGROUND_GONE} and say it has been resumed, at most once; null (neither the
 * transcript nor the pane can be read) changes nothing, so the idle clock alone decides, as it always did. PURE.
 * @param note the idle run's working note
 * @param background what the board reads of the run's background work, or null
 * @param now the time of the reading
 */
function backgroundMark(note: WorkingNote, background: Background, now: number): WorkingNote {
  if (isUnreadable(background)) return note;
  const rest = withoutKeys(note, "noBackgroundSince", "stallReason", "stalled", "resumed");
  if (background === "live") return rest;
  const since = note.noBackgroundSince ?? now;
  if (now - since < BACKGROUND_GONE_MS) return { ...note, noBackgroundSince: since };
  return { ...note, noBackgroundSince: since, stalled: true, stallReason: BACKGROUND_GONE, resumed: true };
}
