/** module: the queues the queue store's tests start from (HEY-274) */
import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import { enqueue, type Entry, type Queue, replace } from "../queue/queue-entries-and-outcomes.ts";
import { emptyQueue } from "./queue.ts";

/** The ticket `key`, as the tracker lists it. */
export const ticketOf = (key: string): Ticket =>
  ({ key, title: key, description: "", url: "", branch: key.toLowerCase(), status: "Backlog", statusOrder: 0, team: "NBF", project: null, priority: 0 }) as Ticket;

/** A paused queue of `keys`, each queued. */
export const queueOf = (...keys: readonly string[]): Queue => enqueue(emptyQueue(3), keys.map(ticketOf), { choice: { model: "opus", effort: "high" }, now: 0 });

/** `queue` with `fields` set on the run of `key`: a new entry in a new queue, whatever the fields say. */
export const withFields = (queue: Queue, key: string, fields: Partial<Entry>): Queue => replace(queue, key, (entry) => ({ ...entry, ...fields }));

/** `queue` as another object that says the same, sharing nothing with it. */
export const copyOf = (queue: Queue): Queue => structuredClone(queue);
