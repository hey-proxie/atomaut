import type { readDisarmSeat } from "../ticket-port/auto-merge-disarm.ts";
import type { Run } from "./code-host-reads.types.ts";

/** A pull request a disarm acts on, with the run seam that reaches the code host. */
export type DisarmPort = { number: string; repo: string; run?: Run; };

/** What a disarm did to a pull request, and whether it is still armed or queued. */
export type DisarmOutcome = { disarmed: boolean; outcome: string; stuck: boolean; };

/** A queued pull request to take out of the queue, with the seat read before the dequeue. */
export type QueuedDisarm = { port: DisarmPort; after: ReturnType<typeof readDisarmSeat>; };
