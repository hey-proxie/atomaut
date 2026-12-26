import type { Queue } from "../queue/queue-entries-and-outcomes.ts";

/** Receives one line of the board's log. */
export type LineSink = (line: string) => void;

/** Reads the board's queue as it is at the time of the call. */
export type QueueReader = () => Queue;
