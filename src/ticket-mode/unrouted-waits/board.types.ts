import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";

/** What the board gives the sweep: its queue, tracker, where its queue file and state directory are, and its clock. */
export type BoardWaits = Readonly<{ store: Readonly<{ get: () => Queue }>; source: Pick<TicketSource, "read" | "comment" | "pullStates">; queuePath: string; stateDir: string; now: () => number }>;
