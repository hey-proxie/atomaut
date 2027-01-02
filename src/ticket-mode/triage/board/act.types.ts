/** Types of `act.ts` and its steps. */
import type { Queue } from "../../queue/queue-entries-and-outcomes.ts";
import type { TriageActed, TriageFiling } from "../../queue-store/triage-runs.types.ts";
import type { TriageSettings } from "../../settings/index.types.ts";
import type { OpenTicket } from "../triage.types.ts";
import type { Hold } from "./hold.types.ts";
import type { Standing } from "./standing.types.ts";

/** What acting needs of the board. */
export type ActingBoard = Readonly<{
  stateDir: string;
  queue: () => Queue;
  now: () => number;
  /** The open tickets. Throws when the tracker cannot be asked. */
  openTickets: () => Promise<readonly OpenTicket[]>;
  /** One of the board's own POST routes, answered in process. */
  post: (path: string, body: Readonly<Record<string, unknown>>) => Promise<readonly [number, unknown]>;
  /** Queue the ticket `key` as the board's own, planned first: why the queue refused it, or null. */
  queueTicket: (key: string) => Promise<string | null>;
  /** How many more tickets the tracker's issue limit leaves, or null for no limit. */
  room: () => number | null;
}>;

export type ActAsk = Readonly<{ dependencies: ActingBoard; settings: TriageSettings; hold: Hold }>;

export type ActResult = Readonly<{ acted: TriageActed; failures: readonly string[] }>;

/** One run's acting: what it was asked, and what it has done so far. */
export type Acting = ActAsk & { acted: { filed: string[]; queued: string[]; closed: string[]; added: string[] }; failures: string[] };

/** The verdicts that stand and the filings recorded, as a step reads them. */
export type Now = Readonly<{ standing: readonly Standing[]; filings: readonly TriageFiling[] }>;

export type Step = (acting: Acting, now: Now) => Promise<void>;
