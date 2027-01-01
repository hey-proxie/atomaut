// @ts-check
/**
 * What the card of a run says while a command of it waits for a lease (HEY-306), laid over the queue as the board thread makes its snapshot. NOTHING IS STORED: the line changes every minute.
 *
 * IT REPLACES ONLY WHAT THE BOARD GUESSED. A wait the worker declared, a stalled note and a note that is not waiting each say something the worker or the board found out, so they are left as they are,
 * but for an ask that has waited ten minutes for cores: who holds the most of them is added after their words (HEY-655).
 *
 * THE VERY SAME QUEUE IS ANSWERED WHILE NOTHING CHANGES, since the request thread is not sent a queue it already has, by its reference.
 */
import { groupBy } from "../../lib/values/group-by.ts";
import type { WaitingAsk } from "../jobserver/index.types.ts";
import { askedWords, holderClause, keepingWords, minutesWords } from "../jobserver/waiting/waiting.ts";
import type { Entry, Queue, WorkingNote } from "../queue/queue-entries-and-outcomes.ts";
import { runUnitName } from "../run-scope/scope.ts";
import type { AskWaits, LaidCard, Line, QueueUpdate, RunAsk } from "./card.types.ts";

/** What lays the lines of the asks that `waits` reads over a queue. With no reader, or nobody waiting, a queue is answered as it came. */
export function budgetCard(waits: AskWaits | undefined): QueueUpdate {
  let last: LaidCard | null = null;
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
  const inRuns = groupBy(waits.filter(isInRun), ({ unit }) => unit);
  return new Map([...inRuns].map(([unit, asks]) => [unit, { text: textOf(asks[0], asks.length - 1), since: asks[0].since, ...addedBy(asks) }]));
}

/** What is added to a card's own words for a run's `asks`: that the first to have waited long for cores has, and who holds the most. PURE. */
function addedBy(asks: readonly WaitingAsk[]): Pick<Line, "added"> {
  const [added] = asks.flatMap((ask) => {
    const held = holderClause(ask);
    return held === null ? [] : `${ask.name} has waited ${minutesWords(ask.waitedMs)} for cores: ${held}${keepingWords(ask)}`;
  });
  return added === undefined ? {} : { added };
}

/** Whether `ask` was made by a run, whose unit it then names. PURE. */
const isInRun = (ask: WaitingAsk): ask is RunAsk => ask.unit !== null;

/** The line for the `first` of a run's commands that wait, and how many `more` do. PURE. */
function textOf(first: WaitingAsk, more: number): string {
  const rest = more === 0 ? "" : `; ${more} more wait${more === 1 ? "s" : ""}`;
  const held = holderClause(first);
  return `${whatOf(first)}, for ${minutesWords(first.waitedMs)}: ${first.name} has not started${held === null ? "" : `; ${held} cores${keepingWords(first)}`}${rest}`;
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

/** `entry` with a line, its `text` and `since` when, on its note: the words of the wait for one parked on background work, a note of its own for one with none, and otherwise its own words, with what is `added` after them. PURE. */
function noted(entry: Entry, { text, since, added }: Line): Entry {
  const note: WorkingNote | undefined = entry.working;
  if (note === undefined) return { ...entry, working: { reason: text, at: since } };
  if (note.waiting === true && note.stalled !== true && note.waits === undefined) return { ...entry, working: { ...note, waitText: text } };
  return added === undefined ? entry : { ...entry, working: withAdded(note, added) };
}

/** `note` with `added` after the words a card says of it (`board-view/pull-status-and-notes/run-notes.ts`): those of its wait, unless it is stalled or has none. PURE. */
function withAdded(note: WorkingNote, added: string): WorkingNote {
  const { reason, waiting, stalled, waitText, waitingOn } = note;
  const after = (words: string): string => `${words}; ${added}`;
  if (stalled === true || waiting !== true) return { ...note, reason: after(reason) };
  if (waitText !== undefined) return { ...note, waitText: after(waitText) };
  return waitingOn === undefined ? { ...note, reason: after(reason) } : { ...note, waitingOn: after(waitingOn) };
}
