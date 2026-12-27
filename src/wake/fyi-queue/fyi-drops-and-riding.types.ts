import type { dropHandoffs } from "../../ticket-mode/seat-prompt/handoff-queue.ts";
import type { QueuedItem } from "./index.types.ts";

/** The seams of dropping expired FYIs: the retirement, the line said for each, and the clock. */
export type ExpiredFyiSeams = { drop?: typeof dropHandoffs; say?: (line: string) => void; now?: number };

/** The options of retiring the FYIs a gate order carried: the queue file, and what retires them. */
export type RetireRiddenFyisOptions = { queuePath: string; drop?: typeof dropHandoffs };

/** A gate order that held FYIs may ride: the seat it is addressed to, its cause key, and its text. */
export type RideableOrder = { session: string; causeKey: string; prompt: string };

/** The gate's orders, each with the FYIs that ride it, keyed by its cause key. */
export type RiddenOrders<GateOrder> = { orders: GateOrder[]; rides: Map<string, string[]> };

/** What riding one order takes: the order, the FYIs held for a later tick, which seats have taken theirs, the rides so far, and the clock. */
export type RideInput<GateOrder, Fyi extends QueuedItem> = {
  order: GateOrder; held: readonly Fyi[]; taken: Set<unknown>; rides: Map<string, string[]>; now: number;
};
