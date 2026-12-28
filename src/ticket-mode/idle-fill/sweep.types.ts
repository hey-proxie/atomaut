import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import type { Ticket } from "../../plugins/contracts/tracker-records.types.ts";
import type { BoardSignal } from "../board-signals/store.ts";
import type { Queue, RunChoice } from "../queue/queue-entries-and-outcomes.ts";
import type { QueuedOrigin } from "../queue/run-log.types.ts";
import type { LedgerStore } from "./ledger.types.ts";

/** The sweep the board calls on a cadence, each pass returning once it has acted. */
export type IdleFillSweep = () => Promise<void>;

/** What the sweep needs of the board: the tracker's reads, the queue and its one add, the saved choice, the settings, the host's load, the ledger, the signals file, and who this instance is. */
export type IdleFillDependencies = Readonly<{
  source: Pick<TicketSource, "labelled" | "blockers" | "claims">;
  /** The findings the filing pass parked (HEY-324), which the fill leaves alone. THROWS when they cannot be read. */
  parked: () => ReadonlySet<string>;
  store: Readonly<{ get: () => Queue }>;
  /** The board's one queue add: the fill passes the origin that marks each run it adds as the board's. */
  queueTickets: (tickets: readonly Ticket[], choice: RunChoice, options: { plan: boolean; origin: QueuedOrigin }) => void;
  runChoice: () => RunChoice;
  /** The settings of `tickets.idleFill` as the board holds them. */
  settings: () => Readonly<{ enabled: boolean; perDay: number }>;
  /** The instance's ticket label, or null when the tracker block sets none. */
  ticketLabel: () => string | null;
  /** The keys of the repositories this machine clones, which a ticket's Region and project are read against. */
  clones: () => readonly string[];
  takenStates: readonly string[];
  claimant: () => string;
  host: () => Readonly<{ load: number; cores: number }>;
  /** Whether the pool holds every run back on purpose (the preflight command failed): nothing starts, so no slot is idle. */
  held: () => boolean;
  now: () => number;
  ledger: LedgerStore;
  /** Replace the idle fill's board signals; a promise given back rejects when the write is lost. */
  signals: (signals: readonly BoardSignal[]) => SignalsKept;
  log: (line: string) => void;
}>;

/** What the sweep remembers between its passes, in memory: when slots were first seen idle, when the tracker was last read, when the cap signal began, the signal last written, and what it has already said. */
export type Memory = { idleSince: number | null; readAt: number | null; capSince: number | null; written: string | undefined; said: Set<string> };

/** The idle fill's settings as one pass reads them. */
export type FillSettings = Readonly<{ enabled: boolean; perDay: number }>;

/** What one pass knows once its slots have been idle long enough: the settings as read and the time it began. */
export type Round = Readonly<{ settings: FillSettings; at: number }>;

/** A round with the ready tickets the tracker listed for it. */
export type ReadRound = Round & Readonly<{ ready: readonly Ticket[] }>;

/** A round that has queued what it could: how many the fill has queued today, and the ready tickets that were left waiting. */
export type CappedRound = Round & Readonly<{ used: number; waiting: readonly Ticket[] }>;

/** What queuing the chosen tickets needs: them, how many the fill had queued today before, the cap, and the time. */
export type Queuing = Readonly<{ chosen: readonly Ticket[]; before: number; perDay: number; at: number }>;

/** What reading the ready tickets needs: the instance's ticket label and the queue they would join. */
export type ReadyRead = Readonly<{ label: string; queue: Queue }>;

/** What a test sets of its board: the queue, the tracker's tickets, the setting, whether the board has a ticket label, and the host's load. */
export type WorldOptions = { queue?: Queue; tickets?: readonly Ticket[]; enabled?: boolean; perDay?: number; noLabel?: true; load?: number; parked?: readonly string[] };

/** A tracker whose labelled listing a test may take away. */
export type TrackerListing = { labelled?: unknown };

/** What a write of the signals gives back. */
export type SignalsKept = Promise<void> | void;
