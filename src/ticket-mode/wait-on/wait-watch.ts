/** Nothing here throws. */
import type { WorkingNote } from "../queue/queue-entries-and-outcomes.ts";
import { MAX_WAKE_TRIES } from "./wait-note.ts";
import { type WaitSeams, readWaits } from "./wait-read.ts";
import { type Judged, judgeWaits } from "./wait-verdict.ts";
import { waitText } from "./wait-text.ts";
import { type Reading, type Wait, waitKey } from "./wait-types.ts";

/** The least time between two reads of the same run's unfinished items: one minute. */
export const POLL_EVERY_MS = 60_000;

/** How many reads of one item in a row may be unreadable before the board says so, once: about 3 minutes at {@link POLL_EVERY_MS}. */
export const UNREADABLE_SAID_AFTER = 3;

/** What the board last read of one run's declared wait, for the note written at `noteAt`. `judged` is the last COMPLETED reading, and `startedAt` when the last read began (a read still under way is `running`). `unreadable` counts each item's reads in a row that said nothing, and `said` holds the items the board has already said so of. */
type WaitPoll = { noteAt: number; readings: ReadonlyMap<string, Reading>; judged: Judged | null; startedAt: number | null; running: boolean; unreadable: Map<string, number>; said: Set<string> };

/** Called once for an item that has been unreadable {@link UNREADABLE_SAID_AFTER} reads in a row, with the item and why. */
export type SaidUnreadable = (wait: Wait, why: string) => void;

/** The polls the board holds, by the run's herdr name: in memory, so a restart reads afresh and the note's own `woke` says whether the worker was already told. */
export type WaitPolls = Map<string, WaitPoll>;

/**
 * The latest completed reading of a run's declared wait, or null when none has completed for the note it holds now.
 *
 * @param polls the polls the board holds
 * @param name the run's herdr name
 * @param note the run's working note
 */
export function judgedWait(polls: WaitPolls, name: string, note: Pick<WorkingNote, "at">): Judged | null {
  const poll = polls.get(name);
  return poll !== undefined && poll.noteAt === note.at ? poll.judged : null;
}

/**
 * Whether a note's declared wait still needs reading: it has events, herdr is not refusing its wake, and its worker has not been woken for it. A repeat (see `repeatOf`) carries the earlier wake, and is read
 * until it is judged: once stalled for re-declaring what had ended, there is nothing left to read.
 *
 * @param note the working note that declares the waits
 */
const needsReading = (note: WorkingNote): boolean => {
  if (note.waits === undefined || (note.wakeTries ?? 0) >= MAX_WAKE_TRIES) return false;
  return note.repeat === true ? note.stalled !== true : note.woke === undefined;
};

/**
 * Starts a read of a run's declared wait when one is due: the note declares events and has not woken its worker, no read is under way, and a minute has passed since the last began. Call it only while the run's agent is
 * idle or done. `say` is told, once, of an item unreadable {@link UNREADABLE_SAID_AFTER} reads in a row. It returns at once; the reading is there for a later tick through {@link judgedWait}. A run with no wait to read drops what was held for it.
 * `readWaits` never rejects, and the catch keeps a defect in this folder's own code from becoming an unhandled rejection that stops the board.
 *
 * @param polls the polls the board holds, by run
 * @param name the run's herdr name
 * @param options the run's working note, clock, seams and say
 * @param options.note the run's working note, which declares the waits
 * @param options.clock the time now, in ms
 * @param options.seams what the reads use to read each wait
 * @param options.say told once of an item that cannot be read
 */
export function pollWhenDue(polls: WaitPolls, name: string, options: { note: WorkingNote; clock: () => number; seams: WaitSeams; say?: SaidUnreadable }): void {
  const { note, clock, seams, say = () => undefined } = options;
  const started = startedPoll({ polls, name, note, clock });
  if (started === undefined) return;
  const { poll, waits, now } = started;
  void readWaits(waits, poll.readings, seams).then((readings) => {
    poll.readings = new Map(readings.map((reading) => [waitKey(reading.wait), reading]));
    countUnreadable(poll, readings, say);
    poll.judged = { verdict: judgeWaits(readings), readAt: now, text: waitText(readings, clock()) };
  }).catch(() => undefined).finally(() => { poll.running = false; });
}

/** The poll a read is starting on, with the wait it reads and the time it starts at: marked as running from now. */
type StartedPoll = Readonly<{ poll: WaitPoll; waits: readonly Wait[]; now: number }>;

/**
 * The poll of a due read, marked as running, or undefined when no read is due. A note with no waits drops the poll held for its run.
 * @param args the polls the board holds, the run's herdr name, its working note and the clock
 */
function startedPoll(args: Readonly<{ polls: WaitPolls; name: string; note: WorkingNote; clock: () => number }>): StartedPoll | undefined {
  const { polls, name, note, clock } = args;
  const { waits } = note;
  if (waits === undefined) return void polls.delete(name);
  if (!needsReading(note)) return undefined;
  const poll = pollFor(polls, name, note);
  const now = clock();
  if (pollNotDue(poll, now)) return undefined;
  poll.running = true;
  poll.startedAt = now;
  return { poll, waits, now };
}

/**
 * Whether a read of the poll is under way, or one began less than {@link POLL_EVERY_MS} before `now`.
 * @param poll the poll held for the note
 * @param now the time now, in ms
 */
function pollNotDue(poll: WaitPoll, now: number): boolean {
  return poll.running || (poll.startedAt !== null && now - poll.startedAt < POLL_EVERY_MS);
}

/** Counts each item's unreadable reads in a row in `poll` from `readings`, and says once, through `say`, of an item that reaches {@link UNREADABLE_SAID_AFTER}. A read that is anything else starts the count again. */
function countUnreadable(poll: WaitPoll, readings: readonly Reading[], say: SaidUnreadable): void {
  for (const reading of readings) countOne(poll, reading, say);
}

function countOne(poll: WaitPoll, reading: Reading, say: SaidUnreadable): void {
  const key = waitKey(reading.wait);
  if (reading.status !== "unreadable") return void poll.unreadable.delete(key);
  const count = (poll.unreadable.get(key) ?? 0) + 1;
  poll.unreadable.set(key, count);
  if (count < UNREADABLE_SAID_AFTER || poll.said.has(key)) return;
  poll.said.add(key);
  withoutFailing(() => say(reading.wait, reading.why));
}

/** Runs `act` and drops what it throws: the log is the board's, and a line it cannot write must not lose a reading. */
const withoutFailing = (act: () => void): void => {
  try {
    act();
  } catch {
    return undefined;
  }
};

/**
 * The poll held for a note: the one for this note, or a fresh one that replaces any held for an earlier note. A reading belongs to the note it was taken for: a newer `working` outcome is a new note and starts afresh.
 *
 * @param polls the polls the board holds, by run
 * @param name the run's herdr name
 * @param note the run's working note
 */
function pollFor(polls: WaitPolls, name: string, note: Pick<WorkingNote, "at">): WaitPoll {
  const held = polls.get(name);
  if (held?.noteAt === note.at) return held;
  const fresh: WaitPoll = { noteAt: note.at, readings: new Map(), judged: null, startedAt: null, running: false, unreadable: new Map(), said: new Set() };
  polls.set(name, fresh);
  return fresh;
}
