import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import type { Queue, RunChoice } from "../queue/queue-entries-and-outcomes.ts";

/** What the board knows of the host when it asks whether slots are idle: the queue, the load against the cores, and the time. */
export type IdleReading = Readonly<{ queue: Queue; load: number; cores: number; now: number }>;

/** What choosing needs: the ready tickets in fill order, how many may be taken, the queue they would join, the repositories this machine clones, and the choice they would be queued on. */
export type FillRequest = Readonly<{ ready: readonly Ticket[]; room: number; queue: Queue; clones: readonly string[]; choice: RunChoice; now: number }>;
