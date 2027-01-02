// @ts-check
import { withoutNulls } from "../../lib/received.ts";
import type { FilingsView } from "../../ticket-mode/board-filing/route.types.ts";
import type { BoardLogRead } from "../../ticket-mode/board-log/board-log.types.ts";
import type { LogKind } from "../../ticket-mode/board-log/board-log-kinds.ts";
import type { HostRead } from "../../ticket-mode/board-routes/host-route.types.ts";
import type { BoardSignalsView } from "../../ticket-mode/board-signals/route.types.ts";
import type { ViewEntry } from "../../ticket-mode/board-view/view-types-and-filters.ts";
import { eventSourcesLine } from "../../ticket-mode/change-hints/event-source.ts";
import { receivedFigures } from "../../ticket-mode/instance-health/received-figures.ts";
import type { PaneRead } from "../../ticket-mode/pane-screen/pane-route.types.ts";
import { isSlotFree } from "../../ticket-mode/queue/waits/slot-free-wait.ts";
import { BoardRefusalError } from "./board-client.ts";
import type { BoardClient } from "./board-client.types.ts";
import type { AsksRead, ConfigRead, EntryRead, FilingsAsk,FoundTicket, HealthRead, QueueRead, SearchOptions } from "./board-reads.types.ts";
/** How many repositories have each source of GitHub changes (HEY-287); no line when `health` does not say. PURE. */
export const eventSourceLines = (health: HealthRead | null): string[] => (health?.eventSources?.length ? [eventSourcesLine(health.eventSources)] : []);

/**
 * The queue as this program holds it: a hold the board writes as null is left out.
 * @param board where the queue is read
 */
export const readQueue = async (board: BoardClient): Promise<QueueRead> => withoutNulls((await board.read("/api/queue")) as QueueRead, ["held"]);
export const readEntry = async (board: BoardClient, key: string): Promise<EntryRead> => (await board.read(`/api/queue/${encodeURIComponent(key)}`)) as EntryRead;
/** `key`'s run as `board` holds it, or null when it has none (its 404). THROWS every other refusal, and a board that does not answer. */
export async function runOrNone(board: BoardClient, key: string): Promise<EntryRead | null> {
  try {
    return await readEntry(board, key);
  } catch (error) {
    if (error instanceof BoardRefusalError && error.status === 404) return null;
    throw error;
  }
}
/**
 * The health as this program holds it: a part the board has none of is left out.
 * @param board where the health is read
 */
export async function readHealth(board: BoardClient): Promise<HealthRead> {
  const read = withoutNulls((await board.read("/api/health")) as HealthRead, ["figures", "watchdog", "load", "eventSources"]);
  return read.figures === undefined ? read : { ...read, figures: receivedFigures(read.figures) };
}
export const readConfig = async (board: BoardClient): Promise<ConfigRead> => withoutNulls((await board.read("/api/config")) as ConfigRead, ["version"]);
export const readAsks = async (board: BoardClient): Promise<AsksRead> => (await board.read("/api/session-asks")) as AsksRead;
/** The signals the reads of `board`'s own found (A11-533): a tracker near its issue limit, a workflow whose runs never start. */
export const readBoardSignals = async (board: BoardClient): Promise<BoardSignalsView> => (await board.read("/api/board-signals")) as BoardSignalsView;
/**
 * The filings the board holds (HEY-160), in the groups of one defect, of `state`: held when none is named.
 * @param board where the filings are read
 * @param asked the state (held, released, dismissed or all), and which of its groups and how much of them
 */
export const readFilings = async (board: BoardClient, asked: FilingsAsk = {}): Promise<FilingsView> => {
  const named = (asked.ids ?? []).map((id) => `&id=${encodeURIComponent(id)}`).join("");
  return (await board.read(`/api/filings?state=${asked.state ?? "held"}${asked.text === true ? "&text=1" : ""}${asked.triage === true ? "&triage=1" : ""}${named}`)) as FilingsView;
};
/**
 * The board's search of `query`: open tickets only, or with `closed` completed, canceled and duplicate ones too.
 * @param board where the search is made
 * @param query the text to search for
 * @param options `closed: true` to search completed, canceled and duplicate tickets too
 */
export async function readSearch(board: BoardClient, query: string, options: SearchOptions = {}): Promise<readonly FoundTicket[]> {
  const found = (await board.read(`/api/search?q=${encodeURIComponent(query)}${options.closed === true ? "&closed=1" : ""}`)) as readonly FoundTicket[];
  return found.map((ticket) => withoutNulls(ticket, ["assignee"]));
}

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

/** What one slot holds: the batch of the run `entry`, else its ticket. PURE. */
export const runKeyOf = (entry: ViewEntry): string => entry.batch ?? entry.ticket.key;

/**
 * The free slots of `queue`: the figure `health` serves, else what the live runs that hold one leave. PURE.
 * @param queue the queue read
 * @param health what `/api/health` answered, or null when it was not read
 */
export const freeSlotsOf = (queue: QueueRead, health: HealthRead | null): number => health?.figures?.runs.freeSlots ?? Math.max(0, queue.max - slotsTaken(queue));

/**
 * The slots taken (HEY-447): the live runs that do not only wait, a batch once. The publish and writer runs are counted by the board's `live` list, which an older board does not send. PURE.
 * @param queue the queue read
 */
export function slotsTaken(queue: QueueRead): number {
  const entries = liveRuns(queue);
  const waiting = new Set(entries.filter(isSlotFree).map((entry) => entry.ticket.key));
  if (queue.live !== undefined) return queue.live.filter(({ run }) => run.split("+").some((key) => !waiting.has(key))).length;
  return new Set(entries.filter((entry) => !isSlotFree(entry)).map(runKeyOf)).size;
}

/**
 * The runs that only wait and hold no slot, a batch once, each named by its tickets' keys. PURE.
 * @param queue the queue read
 */
export function slotFreeRuns(queue: QueueRead): readonly string[] {
  const runs = Map.groupBy(liveRuns(queue).filter(isSlotFree), runKeyOf);
  return runs.values().map((entries) => entries.map((entry) => entry.ticket.key).join("+")).toArray();
}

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
