// @ts-check
/**
 * What the card of a run says while a command of it waits for a lease (HEY-306), laid over the queue as the board thread makes its snapshot. NOTHING IS STORED: the line changes every minute.
 *
 * IT REPLACES ONLY WHAT THE BOARD GUESSED. A wait the worker declared, a stalled note and a note that is not waiting each say something the worker or the board found out, so they are left as they are.
 *
 * THE VERY SAME QUEUE IS ANSWERED WHILE NOTHING CHANGES, since the request thread is not sent a queue it already has, by its reference.
 */
import { groupBy } from "../../lib/group-by.ts";
import { askedWords, minutesWords } from "../jobserver/waiting.ts";
import type { WaitingAsk } from "../jobserver/index.types.ts";
import type { Entry, Queue, WorkingNote } from "../queue/queue-entries-and-outcomes.ts";
import { runUnitName } from "../run-scope/scope.ts";

/** The line a run's card shows for its commands that wait, in the order they asked, and since when the first has. */
type Line = Readonly<{ text: string; since: number }>;

/** What lays the lines of the asks that `waits` reads over a queue. With no reader, or nobody waiting, a queue is answered as it came. */
export function budgetCard(waits: (() => readonly WaitingAsk[]) | undefined): (queue: Queue) => Queue {
  let last: Readonly<{ queue: Queue; lines: string; laid: Queue }> | null = null;
  return (queue) => {
    const lines = linesOf(waits?.() ?? []);
    if (lines.size === 0) return queue;
    const said = JSON.stringify([...lines]);
    if (last?.queue !== queue || last.lines !== said) last = { queue, lines: said, laid: laidOver(queue, lines) };
    return last.laid;
  };
}

/** The line of each run that has a command among `waits`. PURE. */
function linesOf(waits: readonly WaitingAsk[]): ReadonlyMap<string, Line> {
  const inRuns = groupBy(waits.filter((ask) => ask.unit !== null), (ask) => ask.unit!);
  return new Map([...inRuns].map(([unit, asks]) => [unit, { text: textOf(asks[0]!, asks.length - 1), since: asks[0]!.since }]));
}

/** The line for the `first` of a run's commands that wait, and how many `more` do. PURE. */
function textOf(first: WaitingAsk, more: number): string {
  const rest = more === 0 ? "" : `; ${more} more wait${more === 1 ? "s" : ""}`;
  return `${whatOf(first)}, for ${minutesWords(first.waitedMs)}: ${first.name} has not started${rest}`;
}

/** What an ask waits for: its `jobs` with the `freeJobs` there are and the `least` that would do, or else its `reason`. PURE. */
function whatOf({ jobs, least, freeJobs, reason }: WaitingAsk): string {
  if (jobs === undefined || freeJobs === undefined) return `${reason.charAt(0).toUpperCase()}${reason.slice(1)}`;
  const would = least === undefined ? "" : ` (${least} would do)`;
  return `Waiting for ${askedWords({ jobs })}${would}, ${freeJobs} free`;
}

/** `queue` with the line of each run among `lines` on the running tickets of it. PURE. */
function laidOver(queue: Queue, lines: ReadonlyMap<string, Line>): Queue {
  const entries = queue.entries.map((entry) => {
    const line = entry.phase === "running" ? lines.get(runUnitName(entry.batch ?? entry.ticket.key)) : undefined;
    return line === undefined ? entry : noted(entry, line);
  });
  return { ...queue, entries };
}

/** `entry` with a line, its `text` and `since` when, on its note: the words of the wait for one parked on background work, a note of its own for one with none, and as it is otherwise. PURE. */
function noted(entry: Entry, { text, since }: Line): Entry {
  const note: WorkingNote | undefined = entry.working;
  if (note === undefined) return { ...entry, working: { reason: text, at: since } };
  if (note.waiting !== true || note.stalled === true || note.waits !== undefined) return entry;
  return { ...entry, working: { ...note, waitText: text } };
}
