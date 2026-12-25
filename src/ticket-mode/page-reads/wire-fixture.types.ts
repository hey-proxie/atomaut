import { type Socket } from "node:net";

/** A page read as it comes over the wire, for the fixtures. */
export type Wire = Readonly<{
  /** The socket to reach the far end through. */
  socket: string;
  /** How many requests have been sent through it. */
  requests: () => number;
  /** How many bytes have come back through it, headers included. */
  received: () => number;
  close: () => Promise<void>;
}>;

/** A page read that passed, for the fixtures. */
export type Passed = { requests: number; received: number; readonly open: Set<Socket> };
