/** Runs and tickets for the dead-blocker tests (HEY-263). */
import type { Blocker, Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import type { Entry, Queue } from "../queue/queue-entries-and-outcomes.ts";
import { emptyQueue } from "../queue-store/queue.ts";

export const T0 = Date.parse("2026-12-22T10:00:00Z");
export const LABEL = "Ticket mode";

export const ticketOf = (key: string, over: Partial<Ticket> = {}): Ticket =>
  ({ key, title: key, description: "", url: "", branch: key, status: "Backlog", statusType: "backlog", statusOrder: 0, team: "T", project: null, priority: 0, parent: null, labels: [{ name: LABEL, group: null }], ...over }) as Ticket;

export const blocker = (key: string, state = "backlog", status = "Backlog"): Blocker => ({ key, state, status, pulls: {} });

export const runOf = (key: string, phase: Entry["phase"], over: Partial<Entry> = {}): Entry => ({ ticket: ticketOf(key), repos: [], model: "m", effort: "e", phase, queuedAt: T0, ...over }) as Entry;

/** A queued run of `key`, blocked by each of `on`. */
export const waiting = (key: string, ...on: string[]): Entry => runOf(key, "queued", { blockers: on.map((each) => blocker(each)) });

export const finishedAs = (key: string, outcome: Entry["outcome"], over: Partial<Entry> = {}): Entry => runOf(key, "finished", { outcome, finishedAt: T0, ...over });

export const queueOf = (...entries: Entry[]): Queue => ({ ...emptyQueue(3), entries });
