// @ts-check
/**
 * `atomaut mcp`'s read tools (A11-467): board_status, needs_attention, ticket, search_tickets and run_log (board_log is `log-tools.ts`'s).
 *
 * CONCISE BY DEFAULT. Each answers a few lines of at most 2 KB (`cap.ts`), the lines an agent acts on; `detail: true` answers the full record the routes gave as JSON of at most 200 KB, trimmed to fit
 * by whole items with an `omitted` note that says how to read the rest (A11-474). `board_status`'s detail leaves the finished runs out unless `finished: true` asks for a page of them. A board that does not answer is an answer to
 * `board_status` ("not answering: <why>"), since whether the board is up is the question it is for; every other tool is refused with the reason.
 */
import { runStatus } from "../ticket-mode/board-view/pull-status-and-notes/status-and-holds.ts";
import type { ViewEntry } from "../ticket-mode/board-view/view-types-and-filters.ts";
import type { RunEvent } from "../ticket-mode/queue/run-log.types.ts";
import { ATTENTION_LANES, countsOf } from "./attention/lanes.ts";
import type { AttentionLane } from "./attention/lanes.types.ts";
import { failureText } from "./board/board-client.ts";
import type { BoardClient } from "./board/board-client.types.ts";
import { entryOf, readAsks, readBoardSignals, readConfig, readEntry, readFilings, readHealth, readHost, readQueue, readSearch, requestText, runOrNone } from "./board/board-reads.ts";
import type { EntryRead, FoundTicket, QueueRead } from "./board/board-reads.types.ts";
import { agoWords, CONCISE_BYTES, detailText, FINISHED_PAGE, fitLines, oneLine } from "./cap.ts";
import type { TrimmableList } from "./cap.types.ts";
import { attentionItems } from "./needs-attention.ts";
import type { LanedItem } from "./needs-attention.types.ts";
import { answerOrRefusal } from "./protocol.ts";
import type { Tool, ToolAnswer } from "./protocol.types.ts";
import type { FinishedAsk, QueueDetail, ReadDependencies, ReadRun, Settled, StepLike, TicketFilters } from "./read-tools.types.ts";
import { runLines } from "./read-tools/run-lines.ts";
import { statusText } from "./read-tools/status-text.ts";
import { isForMany, KEYS_SCHEMA, manyTickets } from "./tickets/ticket-keys.ts";
import { conciseTicketText, detailTicketText, noRunLines, readTicketText } from "./tickets/ticket-text.ts";
import { DETAIL_SCHEMA, isDetailWanted, KEY_SCHEMA, keyArgument, objectSchema, optionalFlag, optionalPositive, optionalText, textArgument, timeArgument, timeSchema } from "./tool-arguments.ts";
import type { Arguments } from "./tool-arguments.types.ts";

export const READ_ONLY = { readOnlyHint: true, openWorldHint: false } as const;
const LOG_TAIL = 10;

/** The longest `board_status` waits for the host's health (A11-478): the board thread answers `/api/host`, and a status must not wait on a busy board thread for the queue it already has. */
export const HOST_READ_MS = 5000;

const isFinished = (entry: ViewEntry): boolean => entry.phase === "finished";

/**
 * Two times in ascending order, an unknown time first; never NaN. PURE.
 * @param one the first time, or undefined
 * @param two the second time, or undefined
 */
const ascending = (one: number | undefined = -Infinity, two: number | undefined = -Infinity): number => Math.sign(one - two) || 0;

/**
 * Newest finished first; a run with no finish time last. PURE.
 * @param first the first run
 * @param second the second run
 */
const newestFinishedFirst = (first: ViewEntry, second: ViewEntry): number => ascending(second.finishedAt, first.finishedAt);

/**
 * Which runs a too-large detail drops first: finished, then queued, then the runs that are starting or running. PURE.
 * @param entry the run
 */
const dropRank = (entry: ViewEntry): number => (isFinished(entry) ? 0 : (entry.phase === "queued" ? 1 : 2));

/**
 * The order a too-large `board_status` detail drops its runs in: finished runs, oldest finished first; then queued runs, oldest queued first; live runs last. PURE.
 * @param first the first run
 * @param second the second run
 */
function dropFirst(first: unknown, second: unknown): number {
  const [one, two] = [first as ViewEntry, second as ViewEntry];
  const rank = dropRank(one) - dropRank(two);
  if (rank !== 0) return rank;
  return isFinished(one) ? ascending(one.finishedAt, two.finishedAt) : ascending(one.queuedAt ?? one.startedAt, two.queuedAt ?? two.startedAt);
}

const BOARD_RUNS: TrimmableList = {
  path: ["queue", "entries"], drop: dropFirst, keyOf: (entry) => (entry as ViewEntry).ticket.key,
  get: () => "ticket with each key under keys",
};

/**
 * One item as a line: kind, ticket, reason, how long, and what acts on it. PURE.
 * @param item an attention item, with its lane, key and reason
 * @param now the time (ms) the age is told from
 */
const itemLine = (item: LanedItem, now: number): string =>
  `- [${item.kind}] ${item.key ?? "board"}: ${oneLine(item.reason, 220)}${item.since === null ? "" : ` (${agoWords(item.since, now)})`} -> ${item.act}`;

const ATTENTION_ITEMS: TrimmableList = {
  path: ["items"], drop: "back", keyOf: (item) => (item as LanedItem).key ?? undefined, get: () => "ticket with each key under keys; an item with no key is about the board itself, which board_status reads",
};

const FOUND_TICKETS: TrimmableList = { path: [], drop: "back", get: () => "search_tickets with a narrower query, or with the state, project or assignee filters" };

/** The state `search_tickets` is asked with that keeps every ticket, closed ones included (A11-476). */
const ANY_STATE = "any";

/** The read tools, over `dependencies`. */
export function readTools(dependencies: ReadDependencies): Tool[] {
  return [boardStatusTool(dependencies), needsAttentionTool(dependencies), ticketTool(dependencies), searchTicketsTool(dependencies), runLogTool(dependencies)];
}

function boardStatusTool(dependencies: ReadDependencies): Tool {
  return readTool(dependencies, { name: "board_status", title: "Board status", inputSchema: objectSchema({ detail: DETAIL_SCHEMA,
      finished: { type: "boolean", description: `with detail: true, also list finished runs, ${FINISHED_PAGE} a page, newest finished first; the detail leaves them out otherwise and counts them under finishedRuns` },
      page: { type: "integer", minimum: 1, description: "with finished: true, which page of finished runs; 1 when not given" },
      request: { type: "string", description: "a new-ticket request's id: answer that request alone, whole, with its full text" } }),
      description: "Whether the atomaut board is up, its version, slots used and free, whether it is paused, running and queued counts, why the board holds every queued run on purpose when it does, why each queued new-ticket, check, publish and deciding run waits, and why each queued ticket is not starting, the last hour's failed outside calls, loop holds and watchdog restarts, how many repositories send their GitHub changes by webhook and how many are polled, when a run last started, "
        + "and the host: its load against its cores, each atomaut service's state, the deployed version against the newest release, and when auto-update last ran." }, boardStatus);
}

function needsAttentionTool(dependencies: ReadDependencies): Tool {
  return readTool(dependencies, { name: "needs_attention", title: "Needs attention", inputSchema: objectSchema({ detail: DETAIL_SCHEMA }),
      description: "Everything on the board to act on, most urgent first: session asks, Needs-you cards, crashed runs and the tickets they hold, approved pull requests stuck out of the merge queue (green and unqueued, armed and BLOCKED, or not armed, for more than 20 minutes), a board that starts nothing it could, a new-ticket, check, publish or deciding run that has waited more than 20 minutes, a board that holds every queued run on purpose for longer than the watchdog's no-start window, a queue held behind a run waiting on a person, a repository the board holds, with the queued runs it holds, a tracker near or at its issue limit, a workflow whose runs never start, an open pull request no ticket holds that a review or a red check has blocked for more than 20 minutes, a pull request approved at an older commit whose head no reviewer has started on, for more than 20 minutes, any run or open pull request with no new event for longer than its stall timeout (3 h by default), a running run, idle in a wait it declared, whose wait ends more than 60 minutes from now, a ticket the board or a worker would file that a guard rail holds, and open pull requests that conflict or are red. Each item names the tool that acts on it." }, needsAttention);
}

function ticketTool(dependencies: ReadDependencies): Tool {
  return readTool(dependencies, { name: "ticket", title: "Ticket", inputSchema: objectSchema({ key: KEY_SCHEMA, keys: KEYS_SCHEMA,
      text: { type: "boolean", description: "also the ticket's own text, read from the tracker through the board: its Decisions sections, the rest of its description cut to fit, and its newest 3 comments" },
      detail: DETAIL_SCHEMA }),
      description: "One run on the board: its phase, status, outcome, plan step, card line, blockers, each pull request with its state, review and checks, and the last 10 run-log events. A ticket with no run on the board is "
        + "read from the tracker instead: its title, state and address. text: true adds the ticket's Decisions, description and newest comments (the run-log tail then left out); detail: true gives the whole "
        + "description and every comment as JSON. Give key or keys, not both: keys answers one line a ticket (title, phase, status, outcome, pull requests, or the tracker's state)." }, ticket);
}

function searchTicketsTool(dependencies: ReadDependencies): Tool {
  return readTool(dependencies, { name: "search_tickets", title: "Search tickets", inputSchema: objectSchema({ query: { type: "string", description: "words to search the tracker's tickets for" },
      state: { type: "string", description: "\"any\" to include closed tickets (completed, canceled, duplicate) in every state; another value, such as \"Done\", includes closed tickets and keeps those whose state contains it; left out, open tickets only" },
      project: { type: "string", description: "keep tickets whose project contains this" },
      assignee: { type: "string", description: "keep tickets whose assignee's name contains this" }, detail: DETAIL_SCHEMA }, ["query"]),
      description: "Search the workspace's tickets through the board (the board's /api/search): open ones only, unless state is given (state: \"any\" includes closed ones, to check whether work was already done). Answers each ticket's state and whether it has a run on the board. "
        + "With detail: true the answer is the list of tickets, or `{ items, omitted }` when it is trimmed to fit." }, searchTickets);
}

function runLogTool(dependencies: ReadDependencies): Tool {
  return readTool(dependencies, { name: "run_log", title: "Run log", inputSchema: objectSchema({ key: KEY_SCHEMA, since: timeSchema("only events after this"), until: timeSchema("only events at or before this"), detail: DETAIL_SCHEMA }, ["key"]),
      description: "A run's log on the board, newest last, after `since` and up to `until` when they are given. With detail: true the answer is the list of events, or `{ items, omitted }` when it is trimmed to fit, oldest dropped first." }, runLog);
}

/**
 * A read-only tool whose every failure is the board's own sentence, answered as a refusal.
 * @param dependencies the board and the clock
 * @param spec the tool's name, title, input schema and description
 * @param run the read the tool answers with
 */
export function readTool(dependencies: ReadDependencies, spec: Omit<Tool, "call" | "annotations">, run: ReadRun): Tool {
  return { ...spec, annotations: READ_ONLY, call: (commandArguments) => answerOrRefusal(() => run(dependencies, commandArguments)) };
}

/**
 * `run_log(key, since?, until?)`: the run's log after `since` and up to `until`, newest last.
 * @param dependencies the board and the clock
 * @param commandArguments the tool's arguments
 */
async function runLog(dependencies: ReadDependencies, commandArguments: Arguments): Promise<ToolAnswer> {
  const key = keyArgument(commandArguments);
  const since = timeArgument(commandArguments, "since", dependencies.now());
  const until = timeArgument(commandArguments, "until", dependencies.now());
  const read = await readEntry(dependencies.board, key);
  const events = read.runLog.filter(({ at }) => (since === undefined || at > since) && (until === undefined || at <= until));
  if (isDetailWanted(commandArguments)) return { text: detailText(events, [runLogList(key, [])], "run_log with a later since or an earlier until") };
  const head = `${key}: ${events.length} event${events.length === 1 ? "" : "s"}${windowWords(since, until)}, newest last:`;
  return { text: fitLines(head, events.map(eventLine), { limit: CONCISE_BYTES, fromEnd: true }) };
}

/**
 * The trimmable run log at `path` of a run's record: oldest first, read again by `run_log` up to the newest event dropped.
 * @param key the run's key
 */
function runLogList(key: string, path: readonly string[]): TrimmableList {
  return {
    path, drop: "front",
    get: (dropped) => {
      const until = newestAt(dropped);
      return Number.isFinite(until) ? `run_log with key: "${key}", detail: true and until: "${new Date(until).toISOString()}"` : `run_log with key: "${key}" and an earlier since`;
    },
  };
}

/**
 * The latest time (ms) of the run-log events `dropped` holds, or -Infinity when none has a time. PURE.
 * @param dropped the events, each with its `at`
 */
function newestAt(dropped: readonly unknown[]): number {
  let latest = -Infinity;
  for (const event of dropped) latest = Math.max(latest, Number((event as RunEvent).at)) || latest;
  return latest;
}

/**
 * A log event as one line: its time, kind and its other fields. PURE.
 * @param event one entry of the run log
 */
function eventLine(event: RunEvent): string {
  const { at, kind, ...rest } = event as RunEvent & Readonly<Record<string, unknown>>;
  const fields = Object.entries(rest).filter(([, value]) => value !== null && value !== undefined).map(([name, value]) => `${name}=${fieldWords(name, value)}`);
  return oneLine(`${new Date(at).toISOString().slice(0, 16)}Z ${kind}${fields.length === 0 ? "" : ` ${fields.join(" ")}`}`, 160);
}

/** An event field `name` with `value` as a line shows it: a string as it is, the merged `steps` of a removed run by their numbers, anything else as JSON. PURE. */
function fieldWords(name: string, value: unknown): string {
  if (name === "steps" && Array.isArray(value)) return value.map((step: StepLike) => String(step.step)).join(",");
  return typeof value === "string" ? value : JSON.stringify(value);
}

/**
 * A time (ms) as the minute it falls in, in UTC, such as `2026-12-04T14:59Z`. PURE.
 * @param time the time in milliseconds
 */
const minuteStamp = (time: number): string => `${new Date(time).toISOString().slice(0, 16)}Z`;

/**
 * The log's words for the window it was read in, such as ` since 2026-12-04T14:59Z`. PURE.
 * @param since the start of the window (ms), or undefined
 * @param until the end of the window (ms), or undefined
 */
function windowWords(since: number | undefined, until: number | undefined): string {
  return `${since === undefined ? "" : ` since ${minuteStamp(since)}`}${until === undefined ? "" : ` until ${minuteStamp(until)}`}`;
}

/**
 * `search_tickets(query, filters?)`: the board's search, narrowed by the filters, with whether each ticket has a run on the board. With no state it reads open tickets only; `state: "any"` reads closed ones too and
 * keeps every state; any other state reads closed ones too and keeps the tickets in that state, so a closed state such as Done can be named (A11-476).
 * @param dependencies the board and the clock
 * @param commandArguments the tool's arguments
 */
async function searchTickets(dependencies: ReadDependencies, commandArguments: Arguments): Promise<ToolAnswer> {
  const query = textArgument(commandArguments, "query");
  const state = optionalText(commandArguments, "state");
  const filters = { state: state?.trim().toLowerCase() === ANY_STATE ? undefined : state, project: optionalText(commandArguments, "project"), assignee: optionalText(commandArguments, "assignee") };
  const [found, queue] = await Promise.all([state === undefined ? readSearch(dependencies.board, query) : openThenClosed(dependencies.board, query), settled(readQueue(dependencies.board))]);
  const shown = found.filter((each) => isMatchingFilters(each, filters));
  if (isDetailWanted(commandArguments)) return { text: detailText(shown, [FOUND_TICKETS], "search_tickets with a narrower query") };
  const head = `${shown.length} ticket${shown.length === 1 ? "" : "s"} match "${oneLine(query, 60)}"${shown.length < found.length ? ` (${found.length - shown.length} more filtered out)` : ""}:`;
  return { text: fitLines(head, shown.map((each) => `- ${each.key} [${each.status}] ${oneLine(each.title, 90)} (${each.taken ? `taken: ${each.taken}` : onBoardWords(queue.value, each.key)})`)) };
}

/**
 * What the board says of a found ticket's `key`: its run's status, or that it has no run, or that the board was not read. PURE.
 * @param queue the queue as the board holds it, or null when it was not read
 * @param key the ticket's key
 */
function onBoardWords(queue: QueueRead | null, key: string): string {
  if (queue === null) return "board unread";
  const entry = entryOf(queue, key);
  return entry === undefined ? "not on the board" : `on the board: ${runStatus(entry, queue.entries)}`;
}

/**
 * A read that failed is null, with why, so one route down does not lose the rest of an answer.
 * @param read the read to wait for
 */
export async function settled<T>(read: Promise<T>): Promise<Settled<T>> {
  try {
    return { value: await read, failure: null };
  } catch (error) {
    return { value: null, failure: failureText(error) };
  }
}

/**
 * Whether a found ticket passes the filters: each named filter matches, case ignored, as a part of the field. PURE.
 * @param found the ticket found by the search
 * @param filters the filters the search is narrowed by
 */
function isMatchingFilters(found: FoundTicket, filters: TicketFilters): boolean {
  return (isIncludedCaseless(found.status, filters.state) || isIncludedCaseless(found.statusType ?? null, filters.state)) && isIncludedCaseless(found.project, filters.project) && isIncludedCaseless(found.assignee?.name ?? null, filters.assignee);
}

/**
 * Whether `field` contains `wanted`, case ignored; a filter that is not named matches everything. PURE.
 * @param field the field of a found ticket, or null or undefined when it has none
 * @param wanted the text the filter names, or undefined when it names none
 */
const isIncludedCaseless = (field: string | null, wanted: string | undefined): boolean => wanted === undefined || (field ?? "").toLowerCase().includes(wanted.toLowerCase());

/**
 * The open matches, then the closed search's matches that are not among them (A11-476). The closed search is a bounded first page that closed tickets can fill, so it alone could crowd out the open
 * tickets a named state such as Todo keeps: the open search is read too, as it always was.
 * @param board the board to search through
 * @param query the words to search for
 */
async function openThenClosed(board: BoardClient, query: string): Promise<readonly FoundTicket[]> {
  const [open, closed] = await Promise.all([readSearch(board, query), readSearch(board, query, { closed: true })]);
  const seen = new Set(open.map(({ key }) => key));
  return [...open, ...closed.filter(({ key }) => !seen.has(key))];
}

/**
 * `ticket(key, text?, detail?)` of `commandArguments`, read from the board of `dependencies`: one run as the board holds it, unchanged when there is one and no `text`. With `text: true`, or for a ticket with no run on the board, the
 * ticket's own text is read from the board's tracker route too (A11-507).
 */
async function ticket(dependencies: ReadDependencies, commandArguments: Arguments): Promise<ToolAnswer> {
  if (isForMany(commandArguments)) return manyTickets(dependencies.board, commandArguments);
  const key = keyArgument(commandArguments);
  const isWithText = optionalFlag(commandArguments, "text") === true;
  const run = await runOrNone(dependencies.board, key);
  if (run !== null && !isWithText) return { text: isDetailWanted(commandArguments) ? detailText(run, [runLogList(key, ["runLog"])], `ticket without detail, or run_log with key: "${key}"`) : ticketText(run, dependencies.now()) };
  const read = await readTicketText(dependencies.board, key);
  if (isDetailWanted(commandArguments)) return { text: detailTicketText(run, read, runLogList(key, ["run", "runLog"])) };
  if (!isWithText) return { text: noRunLines(read).join("\n") };
  const head = run === null ? noRunLines(read) : runLines(run, dependencies.now());
  return { text: conciseTicketText({ head, read, now: dependencies.now() }) };
}

/** The concise `read` of one run, its card read at `now`: its lines, then the tail of its run log. PURE. */
function ticketText(read: EntryRead, now: number): string {
  const { runLog } = read;
  const head = [...runLines(read, now), `Run log (last ${Math.min(LOG_TAIL, runLog.length)} of ${runLog.length}):`];
  return fitLines(head.join("\n"), runLog.slice(-LOG_TAIL).map((event) => `  ${eventLine(event)}`), { limit: CONCISE_BYTES, fromEnd: true });
}

/**
 * `needs_attention`: the list of what to act on, most urgent first.
 * @param dependencies the board and the clock
 * @param commandArguments the tool's arguments
 */
async function needsAttention(dependencies: ReadDependencies, commandArguments: Arguments): Promise<ToolAnswer> {
  const [asks, queue, health, signals, filings] = await Promise.all([readAsks(dependencies.board), readQueue(dependencies.board), settled(readHealth(dependencies.board)), settled(readBoardSignals(dependencies.board)), settled(readFilings(dependencies.board))]);
  const now = dependencies.now();
  const items = attentionItems({ asks: asks.asks, queue, health: health.value, signals: signals.value?.signals, filings: filings.value ?? undefined }, now);
  const counts = countsOf(items);
  if (isDetailWanted(commandArguments)) return { text: detailText({ counts, items, healthFailure: health.failure, signalsFailure: signals.failure, filingsFailure: filings.failure }, [ATTENTION_ITEMS], "needs_attention without detail") };
  const countsLine = `needs you: ${counts["needs-you"]} · findings waiting: ${counts["findings-waiting"]} · watching: ${counts.watching} · health: ${counts.health}${gatheredWords(counts.gathered)}${unreadWords(health.failure, signals.failure, filings.failure)}`;
  return { text: fitLines(countsLine, [...(items.length === 0 ? ["Nothing needs attention."] : []), ...laneLines(items, now)]) };
}

/**
 * The count of the gathered findings in a line of lane counts, or nothing for none, so a host without the setting reads as before (HEY-609). PURE.
 * @param count how many are gathered
 */
export const gatheredWords = (count: number): string => (count === 0 ? "" : ` · gathered: ${count}`);

/** The title of each lane's heading. */
const LANE_HEADINGS: Readonly<Record<AttentionLane, string>> = { "needs-you": "Needs you", "findings-waiting": "Findings waiting", watching: "Watching", health: "Health", gathered: "Gathered for a rule" };

/**
 * The lines of `items`, in lane order, a heading before each lane that has items and its items after it, most urgent first. PURE.
 * @param items the items, each in its lane
 * @param now the time (ms) the ages are told from
 */
const laneLines = (items: readonly LanedItem[], now: number): string[] => ATTENTION_LANES.flatMap((lane) => {
  const inLane = items.filter((item) => item.lane === lane);
  return inLane.length === 0 ? [] : [`${LANE_HEADINGS[lane]} (${inLane.length}):`, ...inLane.map((item) => itemLine(item, now))];
});

/**
 * What `needs_attention` could not check: a clause per failed read, or nothing. PURE.
 * @param healthFailure why the health read failed, or null
 * @param signalsFailure why the signals read failed, or null
 * @param filingsFailure why the held filings read failed, or null
 */
export function unreadWords(healthFailure: string | null, signalsFailure: string | null, filingsFailure: string | null): string {
  const health = healthFailure === null ? "" : ` (board health unread, so a board that starts nothing is not checked: ${oneLine(healthFailure, 100)})`;
  const signals = signalsFailure === null ? "" : ` (board signals unread: ${oneLine(signalsFailure, 100)})`;
  const filings = filingsFailure === null ? "" : ` (held filings unread, so each is listed as the board's signal says it: ${oneLine(filingsFailure, 100)})`;
  return `${health}${signals}${filings}`;
}

/**
 * The host's health read of `board`, given HOST_READ_MS to answer, or a failure that says why.
 * @param board the board to read the host from
 */
const hostReadOf = (board: BoardClient) => settled(within(readHost(board), HOST_READ_MS));

/**
 * `board_status`: whether the board is up, its version, slots, pause, runs and why each queued one waits, the last hour's failures, the last start, and the host's health (A11-478).
 * @param dependencies the board and the clock
 * @param commandArguments the tool's arguments
 */
async function boardStatus(dependencies: ReadDependencies, commandArguments: Arguments): Promise<ToolAnswer> {
  const ask = finishedAsk(commandArguments);
  const [queue, config, health, host, signals] = await Promise.all([settled(readQueue(dependencies.board)), settled(readConfig(dependencies.board)), settled(readHealth(dependencies.board)), hostReadOf(dependencies.board), settled(readBoardSignals(dependencies.board))]);
  if (queue.value === null) return { text: `Board: not answering: ${queue.failure}` };
  const request = optionalText(commandArguments, "request");
  if (request !== undefined) return { text: requestText(queue.value, request) };
  if (isDetailWanted(commandArguments)) {
    return { text: detailText({ ...queueDetail(queue.value, ask), config: config.value, health: health.value, host: host.value }, [BOARD_RUNS], "board_status without detail, or ticket with a run's key") };
  }
  return { text: statusText({ queue: queue.value, config: config.value, health: health.value, healthFailure: health.failure, host: host.value, hostFailure: host.failure, signals: signals.value?.signals ?? null }, dependencies.now()) };
}

/**
 * `read`, or a failure that says the board thread did not answer within `ms`.
 * @param read the read to wait for
 * @param ms the longest wait (ms)
 */
export async function within<T>(read: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_done, fail) => { timer = setTimeout(() => fail(new Error(`no answer within ${ms / 1000} s: the board thread is busy`)), ms); });
  try {
    return await Promise.race([read, late]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The finished-run arguments of `board_status`. THROWS a sentence naming the argument when one is given without what it needs. PURE.
 * @param commandArguments the tool's arguments
 */
function finishedAsk(commandArguments: Arguments): FinishedAsk {
  const isFinishedAsked = optionalFlag(commandArguments, "finished") === true;
  const page = optionalPositive(commandArguments, "page");
  const isDetailConflict = !isDetailWanted(commandArguments) && (isFinishedAsked || page !== undefined);
  if (isDetailConflict) throw new Error(`${isFinishedAsked ? "finished" : "page"} needs detail: true: the short answer lists no finished runs`);
  if (page !== undefined && !isFinishedAsked) throw new Error("page needs finished: true: it pages the finished runs");
  return { finished: isFinishedAsked, page: page ?? 1 };
}

/**
 * The queue as `board_status`'s detail lists it: the unfinished runs, then the page of finished runs asked for, and what `finishedRuns` says of them. PURE.
 * @param queue the queue as the board holds it
 * @param finished the finished-run ask: whether the finished runs are listed, and the `page` of them
 * @param finished.finished whether the finished runs are listed
 * @param finished.page the page of finished runs listed
 */
function queueDetail(queue: QueueRead, { finished, page }: FinishedAsk): QueueDetail {
  const done = queue.entries.filter(isFinished).toSorted(newestFinishedFirst);
  const unfinished = queue.entries.filter((entry) => !isFinished(entry));
  if (!finished) return { queue: { ...queue, entries: unfinished }, finishedRuns: { total: done.length, shown: 0, get: "board_status with detail: true, finished: true and page: 1; needs_attention lists the finished runs that need acting on" } };
  const shown = done.slice((page - 1) * FINISHED_PAGE, page * FINISHED_PAGE);
  return { queue: { ...queue, entries: [...unfinished, ...shown] }, finishedRuns: { total: done.length, page, pages: Math.ceil(done.length / FINISHED_PAGE), perPage: FINISHED_PAGE } };
}
