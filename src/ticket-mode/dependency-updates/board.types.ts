import type { CodeHost } from "../../plugins/contracts/code-host.ts";
import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import type { Queue, RunChoice } from "../queue/queue-entries-and-outcomes.ts";
import type { OriginReader } from "../reviewer-port/reviewer-port.types.ts";
import type { TicketSettings } from "../settings/index.types.ts";
import type { DependencySweepDependencies } from "./context.types.ts";

/** What the board gives the sweep: its settings, tracker, code host, queue and the one queue add, and where its queue file and saved choice are. */
export type BoardDependencies = Readonly<{
  settings: TicketSettings;
  source: TicketSource;
  codeHost: CodeHost;
  store: Readonly<{ get: () => Queue; set: (next: Queue) => void }>;
  queuePath: string;
  /** The saved choice, read fresh: the model and effort a queued ticket runs with, and the writer's own when one is chosen. */
  choice: () => Readonly<{ model: string; effort: string; writerModel?: string; writerEffort?: string }>;
  queueTickets: (tickets: readonly Ticket[], choice: RunChoice, options: { plan: boolean }) => void;
  wake: () => void;
  now: () => number;
  /** The repositories (`owner/name`) to watch: the ones the reviewer gate names, unless a test names its own. */
  repositories?: () => readonly string[];
  /** Further requests for the writer, given what the sweep has recorded, such as the kinds of unrouted wait (A11-461). Absent: none. */
  moreRequests?: NonNullable<DependencySweepDependencies["requests"]>;
}>;


/** Reads the origin of a clone, given where the clones are. */
export type ReadRemote = () => OriginReader;
