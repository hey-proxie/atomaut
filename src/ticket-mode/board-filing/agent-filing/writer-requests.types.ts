import type { Queue } from "../../queue/queue-entries-and-outcomes.ts";
import type { TicketSettings } from "../../settings/index.types.ts";
import type { FilingLedger } from "../ledger.types.ts";
import type { HoldReason } from "./agent-hold.types.ts";

/** A request of a run: its id, the run's key, and what it asked for. */
export type Asked = Readonly<{ id: string; key: string; request: string }>;

/** What the filing pass lends to {@link queueAsked}: the board's queue, its ledger, whether the tracker is full, and whether a person released the request. */
export type RequestsPass = Readonly<{ queue: AgentQueue; ledger: FilingLedger; trackerFull: boolean; released: boolean }>;

/** What came of handing a request to the ticket writer: the writer run it was queued as, the hold that stopped it, or why the queue did not take it. */
export type AskedAnswer = AgentQueued | Readonly<{ failed: string }>;

/** What a read of one run's file found: its requests, a line for each thing it had to skip or drop, and `unread` when there is a file that could not be read at all. */
export type RequestsRead = Readonly<{ requests: readonly string[]; skipped: readonly string[]; unread?: true }>;

/** What queueing an agent's request needs of a board: the settings it reads, the queue's store, the saved writer choice, the clock and the wake. */
export type AgentQueue = Readonly<{
  settings: Pick<TicketSettings, "writer" | "filing" | "stateDir">;
  store: Readonly<{ get: () => Queue; set: (next: Queue) => void }>;
  choice: () => Readonly<{ writerModel?: string; writerEffort?: string }>;
  now: () => number;
  wake: () => void;
}>;

/** An agent's request: its text, who asked, the ledger the cap is counted from, whether the tracker is full, and whether a person released it from the cap. */
export type AgentAsk = Readonly<{ request: string; agent: string; ledger: FilingLedger; trackerFull: boolean; released?: boolean }>;

/** What queueing answered: the id of the run it queued, or the hold that stopped it. */
export type AgentQueued = Readonly<{ id: string }> | Readonly<{ held: HoldReason }>;
