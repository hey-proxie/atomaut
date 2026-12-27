import type { IdleFillFigure } from "../../ticket-mode/board-view/idle-fill-text.types.ts";
import type { ViewEntry } from "../../ticket-mode/board-view/view-types-and-filters.ts";
import type { RepositoryHold, WriterRun } from "../../ticket-mode/queue/queue-entries-and-outcomes.ts";
import type { LiveRun } from "../../ticket-mode/queue/live-runs.types.ts";
import type { BoardLoadView } from "../../ticket-mode/board-load/board-load.types.ts";
import type { EventSourceRow } from "../../ticket-mode/change-hints/event-source.types.ts";
import type { ShortRunTurn } from "../../ticket-mode/short-run-turn/turn.types.ts";
import type { HealthFigures } from "../../ticket-mode/instance-health/health-figures.ts";
import type { RunEvent } from "../../ticket-mode/queue/run-log.ts";
import type { SessionAsk } from "../../ticket-mode/session-asks/session-asks.types.ts";
import type { AfterMergeCheck } from "../../ticket-mode/queue-view/board-view.types.ts";
import type { PostponedCheck } from "../../ticket-mode/after-merge/route.types.ts";
import type { WatchdogView } from "../../ticket-mode/instance-health/watchdog-record.types.ts";

/**
 * What `GET /api/queue` answers that the tools read: the runs as the list sends them, whether the queue is paused, its cap, why runs are held (`tickets.preflight`), and the version; and every live run by the board's own
 * rule, writer and publish runs among them (`live`), which an older board does not send. A field an older instance does not send is optional here, so a tool says less of an older board rather than fails on it.
 */
export type QueueRead = Readonly<{
  entries: readonly ViewEntry[];
  live?: readonly LiveRun[];
  paused?: boolean;
  max: number;
  /** Why `tickets.preflight` holds every ticket run, or null. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the board writes `held` as null when nothing holds the queue (board-thread.ts:232) and an instance older than this key does not send it (see the QueueRead doc above)
  held?: Readonly<{ name: string; reason: string }> | null;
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

/** What `GET /api/health` answers that the tools read: the rolling figures, the watchdog's record, the board's own load (HEY-274) and each repository's source of GitHub changes (HEY-287), each null when the board has none yet. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the board writes each of these as null when it has none (board-thread.ts:143 and :233, health-route.types.ts:64) and an instance older than the field does not send it (see the HealthRead doc)
export type HealthRead = Readonly<{ figures?: HealthFigures | null; watchdog?: WatchdogView | null; load?: BoardLoadView | null; eventSources?: readonly EventSourceRow[] | null }>;

/** What `GET /api/config` answers that the tools read: the saved choice, the version, and where the number of slots comes from with the host file's own number (both absent from a board older than HEY-447). */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the board writes `version` as null when it has no update note (read-routes.ts:371 takes update.version) and an instance older than the key does not send it
export type ConfigRead = Readonly<{ choice: Readonly<{ model: string; effort: string }>; version?: string | null; max?: number; maxSource?: "queue.json" | "host.json" | "built-in default"; hostMax?: number }>;

/** What `GET /api/session-asks` answers. */
export type AsksRead = Readonly<{ at: number; asks: readonly SessionAsk[] }>;

/** A ticket as `GET /api/search` answers it: the parts the search tool shows and filters by. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the tracker's answer gives assignee null for an unassigned ticket and leaves the key out when its search does not select it; the board passes the tracker's answer through (read-routes.ts:267-271)
export type FoundTicket = Readonly<{ key: string; title: string; status: string; statusType?: string; project: string | null; assignee?: Readonly<{ name: string }> | null; url?: string; taken?: string }>;
/** The options of the board's search: whether completed, canceled and duplicate tickets are searched too. */
export type SearchOptions = Readonly<{ closed?: boolean }>;
