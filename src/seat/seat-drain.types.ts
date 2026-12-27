import type { accountPauseTick } from "../ticket-mode/seat-prompt/seat-allowance.ts";
import type { deliverToSeat } from "../ticket-mode/seat-prompt/seat-delivery.ts";

/** The seams of the seat drain: each one not given is the real one. */
export type DrainDependencies = {
  herdr?: (arguments_: string[], timeoutMs: number, until?: AbortSignal) => Promise<unknown>;
  agents?: () => { label: string; status: string; }[] | null;
  deliver?: typeof deliverToSeat;
  /** The account's limit in force now, asked of every seat in `labels`, or `null`. */
  pause?: (labels: string[]) => ReturnType<typeof accountPauseTick>;
  /** Why one seat is out of allowance, or `null`. */
  unavailable?: (label: string) => string | null;
  log?: (line: string) => void;
  /** The herdr session the seat lives in: this host's ({@link homeSeatSession}) by default. Resolved when a seat is queued for, not when the drain is made. */
  session?: string;
  /** The synchronous herdr the roster, the allowance reads and the delivery ask; real by default. */
  run?: (arguments_: string[]) => string;
};

/** A seat with a queue of orders waiting for it: the seat's label, and the queue file. */
export type Queued = { seat: string; queuePath: string; };

/** The drain a listener makes for one seat: it resolves when the seat's queued entries are delivered or the attempt ends. */
export type SeatDrain = (seat: string, queuePath: string, until?: AbortSignal) => Promise<void>;

/** Where a line is said. */
export type LineSink = (line: string) => void;

/** Where a drain says what became of a seat's orders. */
export type DrainReport = {
  /** The orders went: says each line. */
  delivered: (seat: string, lines: string[]) => void;
  /** The orders still wait: says the line when it is not the one said last. */
  held: (seat: string, line: string) => void;
};

/** The session and report a delivery is made with, on top of the drain's own seams. */
export type DeliveryOptions = { session: string; say: DrainReport; };

/** The herdr session a seat's allowance is asked in. */
export type SessionOption = { session: string; };

/** Why one seat is out of allowance, or `null` when it is not. */
export type AllowanceCheck = (label: string) => string | null;

/** One herdr wait the test drain made: its arguments and its timeout. */
export type HarnessWait = { args: string[]; timeoutMs: number; };

/** One delivery the test drain made: the ids of the handoffs it carried, and the queue it read. */
export type HarnessDelivery = { handoffs: string[]; queuePath: string | undefined; };

/** One seat's wait: the seat, its queue file, and the signal that ends the wait. */
export type SeatWait = { seat: string; queuePath: string; until: AbortSignal | undefined; };
