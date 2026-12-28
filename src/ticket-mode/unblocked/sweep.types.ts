import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import type { BoardSignal } from "../board-signals/store.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { Listed, Seen } from "./detect.types.ts";

/** What the sweep remembers between passes, in memory: what it has seen, when the tracker was last read, the tickets and blockers it listed, who holds each, the queue's refusals and what it has already said. */
export type Memory = {
  seen: Seen;
  readAt: number | null;
  listed: ReadonlyMap<string, Listed>;
  heldBy: ReadonlyMap<string, string>;
  refused: Map<string, string>;
  said: Set<string>;
};

/** What each half of the sweep gave: its signals, or null when it failed. */
export type SyncHalves = Readonly<{ unblocked: readonly BoardSignal[] | null; dead: readonly BoardSignal[] | null }>;

/** How a person parks a ticket, as what changes in the world, and the words the signal says of it. */
export type Parking = Readonly<{ tickets?: Ticket[]; queue?: (queue: Queue) => Queue; why: RegExp }>;

/** The options of a test ticket: its labels, and the fields it overrides. */
export type TicketOptions = Readonly<{ labels?: string[]; over?: Partial<Ticket> }>;

/** The options of a test board: its claims, its queue add, and its ticket label, or none. */
export type BoardOver = {
  claims?: Map<string, string>;
  add?: (keys: readonly string[]) => Promise<{ queued: number } | { refused: string }>;
  label?: string;
  noLabel?: boolean;
};

/** A call the board made to queue tickets: their keys and the choice it was given. */
export type QueueCall = { keys: readonly string[]; after: unknown };

/** A context whose tracker source a test replaces. */
export type SourceSlot = { source: unknown };

/** Whether the queue is still wanted when the add is made. */
export type WantedCheck = () => boolean;
