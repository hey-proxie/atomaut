/**
 * Ticket, queue and run fixtures that the queue test files share.
 */
import { present } from "../../lib/present.ts";
import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import { emptyQueue } from "../queue-store/queue.ts";
import { enqueue, type Outcome, type Queue } from "./queue-entries-and-outcomes.ts";
import { finish, markRunning, markStarting } from "./queue-transitions.ts";

export const ticket = (key: string) => ({ key, title: key, description: "", url: "", branch: key.toLowerCase(), status: "Backlog", statusOrder: 0, team: "NBF", project: null, priority: 0 }) as Ticket;

export const choice = { model: "opus", effort: "high" };

export const keys = (queue: Queue) => queue.entries.map((entry) => entry.ticket.key);

/** Ticket A queued on a two-slot queue, not started. */
export const queuedA = () => enqueue(emptyQueue(2), [ticket("A")], { choice, now: 1 });

export const planChoice = { model: "opus", effort: "max" };

export const batched = { choice: planChoice, batch: true };

export const pr = { repo: "app", url: "https://github.com/x/app/pull/1" };

/** The head the watch read as ready to merge (A11-179): approved at it, no required check red or running. */
export const GREEN_HEAD = { head: "h1", approved: true, review: "approved", red: [], pending: [] } as const;

export const readyToMerge = (fields: Record<string, unknown> = {}) => endedWith({ kind: "reviewed", prs: [pr] }, { review: [pr], pullStates: { [pr.url]: "open" }, pullHeads: { [pr.url]: GREEN_HEAD }, ...fields });

/**
 * A queue whose one run, A, ended with `outcome` after a worker in session `s1`.
 * @param outcome how run A ended
 * @param fields the entry's own fields, set over run A once it has ended
 */
export function endedWith(outcome: Outcome, fields: Record<string, unknown> = {}): Queue {
  const enqueued = enqueue(emptyQueue(3), [ticket("A"), ticket("B")], { choice, now: 1 });
  const starting = markStarting(enqueued, "A", { now: 2 });
  const queue = markRunning(starting, "A", { workspace: "w1", pane: "w1:p1" });
  const ended = finish(queue, "A", { outcome, now: 3, record: { tokens: { input: 1, output: 2 }, session: "s1" } });
  return { ...ended, entries: ended.entries.map((entry) => (entry.ticket.key === "A" ? { ...entry, ...fields } : entry)) };
}

export const entryOfA = (queue: Queue) => present(queue.entries.find((entry) => entry.ticket.key === "A"), "the queue entry of ticket A");

