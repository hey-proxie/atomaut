import type { WaitingAsk } from "../jobserver/index.types.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";

/** The line a run's card shows for its commands that wait, in the order they asked, since when the first has, and what is `added` after words the card has of its own. */
export type Line = Readonly<{ text: string; since: number; added?: string }>;

/** An ask of a run that waits: it names the unit of the run. */
export type RunAsk = WaitingAsk & Readonly<{ unit: string }>;

/** Reads the asks that wait on a budget. */
export type AskWaits = () => readonly WaitingAsk[];

/** Changes a queue, and gives back the changed queue. */
export type QueueUpdate = (queue: Queue) => Queue;

/** The card last laid out: the queue it was laid from, its lines, and the queue with it. */
export type LaidCard = Readonly<{ queue: Queue; lines: string; laid: Queue }>;
