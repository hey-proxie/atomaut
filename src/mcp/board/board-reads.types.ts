import type { PostponedCheck } from "../../ticket-mode/after-merge/route.types.ts";
import type { FilingState } from "../../ticket-mode/board-filing/route/listing.ts";
import type { BoardLoadView } from "../../ticket-mode/board-load/board-load.types.ts";
import type { IdleFillFigure } from "../../ticket-mode/board-view/idle-fill-text.types.ts";
import type { ViewEntry } from "../../ticket-mode/board-view/view-types-and-filters.ts";
import type { EventSourceRow } from "../../ticket-mode/change-hints/event-source.types.ts";
import type { HealthFigures } from "../../ticket-mode/instance-health/health-figures.ts";
import type { WatchdogView } from "../../ticket-mode/instance-health/watchdog-record.types.ts";
import type { LiveRun } from "../../ticket-mode/queue/live-runs.types.ts";
import type { RepositoryHold, WriterRun } from "../../ticket-mode/queue/queue-entries-and-outcomes.ts";
import type { RunEvent } from "../../ticket-mode/queue/run-log.ts";
import type { AfterMergeCheck } from "../../ticket-mode/queue-view/board-view.types.ts";
import type { SessionAsk } from "../../ticket-mode/session-asks/session-asks.types.ts";
import type { ShortRunTurn } from "../../ticket-mode/short-run-turn/turn.types.ts";

/**
 * What `GET /api/queue` answers that the tools read: the runs as the list sends them, whether the queue is paused, its cap, why runs are held (`tickets.preflight`), and the version; and every live run by the board's own
 * rule, writer and publish runs among them (`live`), which an older board does not send. A field an older instance does not send is optional here, so a tool says less of an older board rather than fails on it.
 */
export type QueueRead = Readonly<{
  entries: readonly ViewEntry[];
  live?: readonly LiveRun[];
  paused?: boolean;
  max: number;
  /** Why `tickets.preflight` holds every ticket run, while it does. */
  held?: Readonly<{ name: string; reason: string }>;
  /** The queued short runs, in the order they are offered a slot (HEY-284): absent from a board older than it. */
  shortRuns?: readonly ShortRunTurn[];
  update?: Readonly<{ version: string | null }>;
  /** The idle fill's count of the day beside its cap, or whether it is off (A11-559): absent from a board older than it, and from one whose ledger cannot be read. */
  idleFill?: IdleFillFigure;
  /** The repositories the board holds, by clone key (HEY-109): the queue's own field, which `/api/queue` serves with the entries. Absent when none is held, and from a board older than the hold. */
  repoHolds?: Readonly<Record<string, RepositoryHold>>;
  /** The new-ticket runs (HEY-285), each without a Grill run's ticket text: the queue's own field. Absent from a board older than it. */
  writers?: readonly Omit<WriterRun, "startedFrom">[];
  /** The person's After-merge checks: those that wait on one, and a person's failed ones whose follow-up is undecided. */
  afterMergeChecks?: readonly AfterMergeCheck[];
  /** The After-merge checks a `read-again` postponed (HEY-469): absent from a board older than it. */
  afterMergePostponed?: readonly PostponedCheck[];
}>;

/** What `GET /api/queue/<key>` answers: the run in full and its log, oldest event first. */
export type EntryRead = Readonly<{ entry: ViewEntry & Readonly<{ ticket: Readonly<{ title?: string }> }>; runLog: readonly RunEvent[] }>;

/** What `GET /api/health` answers that the tools read: the rolling figures, the watchdog's record, the board's own load (HEY-274) and each repository's source of GitHub changes (HEY-287), each left out when the board has none yet (`readHealth` leaves out what the board writes as null). */
export type HealthRead = Readonly<{ figures?: HealthFigures; watchdog?: WatchdogView; load?: BoardLoadView; eventSources?: readonly EventSourceRow[] }>;

/** What `GET /api/config` answers that the tools read: the saved choice, the version, and where the number of slots comes from with the host file's own number (both absent from a board older than HEY-447). */
export type ConfigRead = Readonly<{ choice: Readonly<{ model: string; effort: string }>; version?: string; max?: number; maxSource?: "queue.json" | "host.json" | "built-in default"; hostMax?: number }>;

/** What `GET /api/session-asks` answers. */
export type AsksRead = Readonly<{ at: number; asks: readonly SessionAsk[] }>;

/** A ticket as `GET /api/search` answers it: the parts the search tool shows and filters by. */
export type FoundTicket = Readonly<{ key: string; title: string; status: string; statusType?: string; project: string | null; assignee?: Readonly<{ name: string }>; url?: string; taken?: string }>;
/** The options of the board's search: whether completed, canceled and duplicate tickets are searched too. */
export type SearchOptions = Readonly<{ closed?: boolean }>;

/** Which filings `readFilings` reads: of a state, only the groups that hold one of `ids`, with `text` each member's whole text (HEY-674), and with `triage` what triage did beside them (HEY-675). */
export type FilingsAsk = Readonly<{ state?: FilingState; ids?: readonly string[]; text?: boolean; triage?: boolean }>;
