import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import type { IdleBlocker } from "../board-view/waits/idle-blocker.types.ts";
import type { Queue, RunChoice } from "../queue/queue-entries-and-outcomes.ts";

/** What the sweep needs of the board: the tracker's reads and its completion, the queue and its one add, the saved choice, and who this instance is. */
export type IdleBlockerDependencies = Readonly<{
  source: Pick<TicketSource, "read" | "complete" | "claims" | "stateTypes">;
  store: Readonly<{ get: () => Queue }>;
  /** The board's one queue add (`POST /api/queue` uses it). */
  queueTickets: (tickets: readonly Ticket[], choice: RunChoice, options: { plan: boolean }) => void;
  /** The saved choice, read fresh: the model and effort a queued ticket runs with. */
  runChoice: () => RunChoice;
  /** The states `tickets.providers.tracker.takenStates` names, and this instance's own claimant name: what tells a ticket another instance holds. */
  takenStates: readonly string[];
  claimant: () => string;
  log: (line: string) => void;
}>;

/** Says one line of the sweep's log, once for each line. */
export type SayOnce = (line: string) => void;

/** The sweep as the feedback cadence calls it: it settles when the sweep has done its turn. */
export type IdleSweep = () => Promise<void>;

/** What the reason of an idle blocker left alone is read from: the deps, the blocker's decision, the ticket and its claimant. */
export type LeftAloneInput = Readonly<{ deps: IdleBlockerDependencies; idle: IdleBlocker; ticket: Ticket; claimant: string | undefined }>;

/** One sweep of the idle tickets. */
export type SweepTask = () => Promise<void>;
