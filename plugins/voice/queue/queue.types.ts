import type { Ticket } from "./queue-files.types.ts";
import type { ProcessAlive } from "../index.types.ts";

/** A ticket that is still live, with the name of its file in the queue. */
export type Held = Readonly<{ name: string; ticket: Ticket }>;

/** The options of the speech queue: the folder it is kept in, the clock, what tells a process is alive, and the pid of this process. */
export type QueueOptions = Readonly<{ directory: string; now: () => number; isAlive: ProcessAlive; pid?: number }>;
