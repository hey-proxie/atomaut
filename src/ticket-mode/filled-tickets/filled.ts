// @ts-check
/**
 * Which tickets are filled (HEY-523): those the board queued from what waited, not a person. A filled ticket's starts give way to a person's work (`give-way.ts`). PURE.
 */
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { runOf } from "../queue/queue-transitions.ts";
import { logOf } from "../queue/run-log.ts";
import type { IsFilled, Question } from "./give-way.types.ts";

/** The reasons of a board's queueing that bring new work: an `unblocked` ticket is usually part of a chain a person filed. */
const FILL_REASONS: ReadonlySet<string> = new Set(["idle-fill", "operator"]);

/**
 * Whether the run of `entry` is filled: a batch only when all its tickets are.
 * @param queue the queue the run is in
 * @param entry one ticket of the run
 */
export function isFilledRun(queue: Queue, entry: Entry): boolean {
  return queue.entries.filter((each) => runOf(each) === runOf(entry)).every(({ ticket }) => isFilledTicket(queue, ticket.key));
}

/**
 * {@link isFilledRun} for many runs of one `queue`: the queue is grouped by run once, and each ticket's log is read at most once.
 * @param queue the queue, as it is when the answers are wanted
 */
export function filledRunsOf(queue: Queue): IsFilled {
  let members: ReadonlyMap<string, readonly Entry[]> | null = null;
  const tickets = new Map<string, boolean>();
  const runs = new Map<string, boolean>();
  const isFilledKey = ({ ticket: { key } }: Entry): boolean => remembered(tickets, key, () => isFilledTicket(queue, key));
  return (entry) => remembered(runs, runOf(entry), () => {
    members ??= Map.groupBy(queue.entries, runOf);
    return (members.get(runOf(entry)) ?? []).every(isFilledKey);
  });
}

/** What `answers` keeps under `key`, asked of `question` the first time. */
export function remembered(answers: Map<string, boolean>, key: string, question: Question): boolean {
  const known = answers.get(key);
  if (known !== undefined) return known;
  const isSo = question();
  answers.set(key, isSo);
  return isSo;
}

/**
 * Whether the newest `queued` event of the ticket `key` is the fill's: by the board, to fill a slot or through the operator run, or for a finding, and no person has taken the ticket over since (HEY-632).
 * @param queue the queue whose run log says who queued it
 * @param key the ticket
 */
export function isFilledTicket(queue: Queue, key: string): boolean {
  const queued = logOf(queue, key).findLast(({ kind }) => kind === "queued");
  if (queued?.kind !== "queued" || queued.by !== "board" || queued.taken === true) return false;
  return queued.finding === true || FILL_REASONS.has(queued.reason ?? "");
}
