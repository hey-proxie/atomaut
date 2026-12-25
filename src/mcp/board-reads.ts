// @ts-check
import { type BoardClient, BoardRefusal } from "./board-client.ts";
import type { IdleFillFigure } from "../ticket-mode/board-view/idle-fill-text.types.ts";
import type { ViewEntry } from "../ticket-mode/board-view/view-types-and-filters.ts";
import type { RepoHold, WriterRun } from "../ticket-mode/queue/queue-entries-and-outcomes.ts";
import type { LiveRun } from "../ticket-mode/queue/live-runs.ts";
import type { LogKind } from "../ticket-mode/board-log/board-log-kinds.ts";
import type { BoardLogRead } from "../ticket-mode/board-log/board-log.types.ts";
import type { BoardLoadView } from "../ticket-mode/board-load/board-load.types.ts";
import { eventSourcesLine } from "../ticket-mode/change-hints/event-source.ts";
import type { EventSourceRow } from "../ticket-mode/change-hints/event-source.types.ts";
import type { HostRead } from "../ticket-mode/board-routes/host-route.types.ts";
import type { ShortRunTurn } from "../ticket-mode/short-run-turn/turn.ts";
import type { PaneRead } from "../ticket-mode/pane-screen/pane-route.ts";
import type { HealthFigures } from "../ticket-mode/instance-health/health-figures.ts";
import type { RunEvent } from "../ticket-mode/queue/run-log.ts";
import type { SessionAsk } from "../ticket-mode/session-asks/session-asks.ts";
import type { BoardSignalsView } from "../ticket-mode/board-signals/route.types.ts";
import type { FilingsView, FilingState } from "../ticket-mode/board-filing/route.ts";
import type { WatchdogView } from "../ticket-mode/instance-health/watchdog-record.ts";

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
  held?: Readonly<{ name: string; reason: string }> | null;
  /** The queued short runs, in the order they are offered a slot (HEY-284): absent from a board older than it. */
  shortRuns?: readonly ShortRunTurn[];
  update?: Readonly<{ version: string | null }>;
  /** The idle fill's count of the day beside its cap, or whether it is off (A11-559): absent from a board older than it, and from one whose ledger cannot be read. */
  idleFill?: IdleFillFigure;
  /** The repositories the board holds, by clone key (HEY-109): the queue's own field, which `/api/queue` serves with the entries. Absent when none is held, and from a board older than the hold. */
  repoHolds?: Readonly<Record<string, RepoHold>>;
  /** The new-ticket runs (HEY-285), each without a Grill run's ticket text: the queue's own field. Absent from a board older than it. */
  writers?: readonly Omit<WriterRun, "startedFrom">[];
}>;

/** What `GET /api/queue/<key>` answers: the run in full and its log, oldest event first. */
export type EntryRead = Readonly<{ entry: ViewEntry & Readonly<{ ticket: Readonly<{ title?: string }> }>; runLog: readonly RunEvent[] }>;

/** What `GET /api/health` answers that the tools read: the rolling figures, the watchdog's record, the board's own load (HEY-274) and each repository's source of GitHub changes (HEY-287), each null when the board has none yet. */
export type HealthRead = Readonly<{ figures?: HealthFigures | null; watchdog?: WatchdogView | null; load?: BoardLoadView | null; eventSources?: readonly EventSourceRow[] | null }>;

/** How many repositories have each source of GitHub changes (HEY-287); no line when `health` does not say. PURE. */
export const eventSourceLines = (health: HealthRead | null): string[] => (health?.eventSources?.length ? [eventSourcesLine(health.eventSources)] : []);

/** What `GET /api/config` answers that the tools read: the saved choice and the version. */
export type ConfigRead = Readonly<{ choice: Readonly<{ model: string; effort: string }>; version?: string | null; max?: number }>;

/** What `GET /api/session-asks` answers. */
export type AsksRead = Readonly<{ at: number; asks: readonly SessionAsk[] }>;

/** A ticket as `GET /api/search` answers it: the parts the search tool shows and filters by. */
export type FoundTicket = Readonly<{ key: string; title: string; status: string; statusType?: string; project: string | null; assignee?: Readonly<{ name: string }> | null; url?: string; taken?: string }>;

export const readQueue = async (board: BoardClient): Promise<QueueRead> => (await board.read("/api/queue")) as QueueRead;
export const readEntry = async (board: BoardClient, key: string): Promise<EntryRead> => (await board.read(`/api/queue/${encodeURIComponent(key)}`)) as EntryRead;
/** `key`'s run as `board` holds it, or null when it has none (its 404). THROWS every other refusal, and a board that does not answer. */
export async function runOrNone(board: BoardClient, key: string): Promise<EntryRead | null> {
  try {
    return await readEntry(board, key);
  } catch (error) {
    if (error instanceof BoardRefusal && error.status === 404) return null;
    throw error;
  }
}
export const readHealth = async (board: BoardClient): Promise<HealthRead> => (await board.read("/api/health")) as HealthRead;
export const readConfig = async (board: BoardClient): Promise<ConfigRead> => (await board.read("/api/config")) as ConfigRead;
export const readAsks = async (board: BoardClient): Promise<AsksRead> => (await board.read("/api/session-asks")) as AsksRead;
/** The signals the reads of `board`'s own found (A11-533): a tracker near its issue limit, a workflow whose runs never start. */
export const readBoardSignals = async (board: BoardClient): Promise<BoardSignalsView> => (await board.read("/api/board-signals")) as BoardSignalsView;
/**
 * The filings the board holds (HEY-160), in the groups of one defect, of `state`: held when none is named.
 * @param board where the filings are read
 * @param state which filings: held, released, dismissed or all
 */
export const readFilings = async (board: BoardClient, state: FilingState = "held"): Promise<FilingsView> => (await board.read(`/api/filings?state=${state}`)) as FilingsView;
/**
 * The board's search of `query`: open tickets only, or with `closed` completed, canceled and duplicate ones too.
 * @param board where the search is made
 * @param query the text to search for
 * @param options `closed: true` to search completed, canceled and duplicate tickets too
 */
export const readSearch = async (board: BoardClient, query: string, options: Readonly<{ closed?: boolean }> = {}): Promise<readonly FoundTicket[]> =>
  (await board.read(`/api/search?q=${encodeURIComponent(query)}${options.closed === true ? "&closed=1" : ""}`)) as readonly FoundTicket[];

/**
 * The board's own log lines after `sinceMs`, of `kind` when one is named.
 * @param board where the log lines are read
 * @param sinceMs the time in milliseconds after which lines are read
 * @param kind the log kind to keep, or undefined for every kind
 */
export const readBoardLog = async (board: BoardClient, sinceMs: number, kind: LogKind | undefined): Promise<BoardLogRead> =>
  (await board.read(`/api/board-log?since=${sinceMs}${kind === undefined ? "" : `&kind=${kind}`}`)) as BoardLogRead;
/**
 * The host's load, cores, services and last update.
 * @param board where the host is read
 */
export const readHost = async (board: BoardClient): Promise<HostRead> => (await board.read("/api/host")) as HostRead;
/**
 * The last `lines` lines of the terminal of `key`'s run, redacted, with the prompt it shows.
 * @param board where the terminal is read
 * @param key the key of the run
 * @param lines how many terminal lines to read
 */
export const readPane = async (board: BoardClient, key: string, lines: number): Promise<PaneRead> =>
  (await board.read(`/api/pane?key=${encodeURIComponent(key)}&lines=${lines}`)) as PaneRead;

/**
 * The run of `key` in a queue read, or undefined. PURE.
 * @param queue the queue read to search
 * @param key the ticket key of the run
 */
export const entryOf = (queue: QueueRead, key: string): ViewEntry | undefined => queue.entries.find((entry) => entry.ticket.key === key);

/**
 * The runs that hold a slot or are taking one: starting or running. PURE.
 * @param queue the queue read to filter
 */
export const liveRuns = (queue: QueueRead): readonly ViewEntry[] => queue.entries.filter(({ phase }) => phase === "starting" || phase === "running");

/**
 * The new-ticket request `id` of the queue as JSON, its text whole (HEY-285): the board's detail is cut at 200 KB and drops requests to fit. THROWS when the board holds none by that id. PURE.
 * @param queue the queue read
 * @param id the request's id
 */
export function requestText(queue: Pick<QueueRead, "writers">, id: string): string {
  const run = queue.writers?.find((each) => each.id === id);
  if (run === undefined) throw new Error(`no new-ticket request ${id} on the board`);
  return JSON.stringify(run, null, 1);
}
