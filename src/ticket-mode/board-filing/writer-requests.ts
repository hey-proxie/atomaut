// @ts-check
/**
 * A run's requests to the ticket writer (HEY-161): `writer-request.json` in its ticket's folder, beside `outcome.json` and `found-on-path.json`. A run never reaches `atomaut mcp`, the board's key or its routes, so it writes
 * what it wants written here, and the board's filing pass (`sweep.ts`) hands each entry to the ticket writer, as a quick request with auto placement stamped with the run's key, within the same daily cap and tracker-full hold
 * as every other filing (`agent-hold.ts`).
 *
 * The file is an array of at most {@link MAX_REQUESTS} objects, `{ "request": "<the request, 1 to {@link REQUEST_CHARS} characters>" }`. THE FILE IS A RUN'S, SO IT IS READ STRICTLY, as `found.ts` reads its file: a file that cannot
 * be read as an array is skipped whole and said, an entry that breaks a limit is dropped and said, the rest are read.
 *
 * {@link queueAgentWriterRequest} is the one place an agent's request is held or queued: the `/api/writer` route calls it for a request that carries `agent` (the `write_tickets` tool), and the pass calls it for a file's entry.
 */
import { createHash } from "node:crypto";
import { join } from "node:path";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import { queueWriter } from "../queue-store/queue.ts";
import { attempt, messageOf } from "../../lib/attempt.ts";
import type { TicketSettings } from "../settings/settings.ts";
import { WRITER_REQUEST_CHARS } from "../run-filing/writer-limits.ts";
import { agentFilingHold } from "./agent-hold.ts";
import type { HoldReason } from "./agent-hold.types.ts";
import { parsedArray, readRunFile } from "./found.ts";
import { logAgentRequest, agentRequestsToday } from "./agent-requests.ts";
import { WRITER_REQUEST_PREFIX } from "./ledger.ts";
import type { FilingLedger } from "./ledger.types.ts";

/** The file's name in a ticket's folder. */
export const WRITER_REQUEST_FILE = "writer-request.json";

/** The most requests read from one run's file: one run cannot spend the day's cap alone, and the same limit `found-on-path.json` has. */
export const MAX_REQUESTS = 3;

/**
 * The line a run's request ends with, so the writer's tickets and the board's log trace back to the run.
 * @param key the run's ticket key
 */
export const askedBy = (key: string): string => `Asked by ${key}'s run.`;

/** The most characters of an entry, leaving room under the writer's limit for the line {@link askedBy} adds. */
export const REQUEST_CHARS = WRITER_REQUEST_CHARS - 200;

/** The most characters of the `agent` a request names. */
export const AGENT_CHARS = 40;

/** A request of a run: its id, the run's key, and what it asked for. */
export type Asked = Readonly<{ id: string; key: string; request: string }>;

/** What the filing pass lends to {@link queueAsked}: the board's queue, its ledger, whether the tracker is full, and whether a person released the request. */
export type RequestsPass = Readonly<{ queue: AgentQueue; ledger: FilingLedger; trackerFull: boolean; released: boolean }>;

/** What came of handing a request to the ticket writer: the writer run it was queued as, the hold that stopped it, or why the queue did not take it. */
export type AskedAnswer = AgentQueued | Readonly<{ failed: string }>;

/**
 * Hand the request `asked` to the ticket writer. A queue that refuses (three requests are unfinished) is an answer, and the request is left for the next pass.
 * @param pass what the filing pass lends
 * @param asked the request
 */
export function queueAsked(pass: RequestsPass, asked: Asked): AskedAnswer {
  const { queue, ledger, trackerFull, released } = pass;
  const result = attempt(() => queueAgentWriterRequest(queue, { request: `${asked.request}\n\n${askedBy(asked.key)}`, agent: asked.key, ledger, trackerFull, released }));
  return result.ok ? result.value : { failed: messageOf(result.error) };
}

/**
 * The first characters of a request, on one line: what a held one is listed as. PURE.
 * @param request what the run asked for
 */
export const requestTitle = (request: string): string => request.replace(/\s+/g, " ").slice(0, 120);

/** What a read of one run's file found: its requests, a line for each thing it had to skip or drop, and `unread` when there is a file that could not be read at all. */
export type RequestsRead = Readonly<{ requests: readonly string[]; skipped: readonly string[]; unread?: true }>;

/**
 * The requests in the run `key`'s file in `dir`, its ticket's folder: none for a folder with no file; a file that is no regular file, is too big or cannot be read is one skip, with the reason.
 * @param dir the ticket's folder
 * @param key the run's ticket key
 */
export function readWriterRequests(dir: string, key: string): RequestsRead {
  const read = readRunFile(join(dir, WRITER_REQUEST_FILE), "requests");
  if (read === null) return { requests: [], skipped: [] };
  return "skip" in read ? { requests: [], skipped: [read.skip], unread: true } : parseWriterRequests(read.text, key);
}

/**
 * The requests in `text`, the content of the run `key`'s file: at most {@link MAX_REQUESTS}, each valid. A text that is not an array is one skip. PURE.
 * @param text the file's text
 * @param key the run's ticket key
 */
export function parseWriterRequests(text: string, key: string): RequestsRead {
  const parsed = parsedArray(text);
  if (parsed === null) return { requests: [], skipped: [`${WRITER_REQUEST_FILE} of ${key} is not an array of requests`] };
  const read = parsed.slice(0, MAX_REQUESTS).map((entry, index) => ({ request: requestOf(entry), number: index + 1 }));
  const over = parsed.length > MAX_REQUESTS ? [`${WRITER_REQUEST_FILE} of ${key} holds ${parsed.length} requests: only the first ${MAX_REQUESTS} are read`] : [];
  const dropped = read.filter(({ request }) => request === null).map(({ number }) => `request ${number} of ${key} has no \`request\` of 1 to ${REQUEST_CHARS} characters: dropped`);
  return { requests: read.flatMap(({ request }) => (request === null ? [] : [request])), skipped: [...over, ...dropped] };
}

/**
 * The request `entry` holds, trimmed, or null when it is no object with a `request` of 1 to {@link REQUEST_CHARS} characters. PURE.
 * @param entry one element of the file's array
 */
function requestOf(entry: unknown): string | null {
  if (typeof entry !== "object" || entry === null || Array.isArray(entry)) return null;
  const { request } = entry as Record<string, unknown>;
  return typeof request === "string" && request.trim() !== "" && request.trim().length <= REQUEST_CHARS ? request.trim() : null;
}

/**
 * The id of the request `request` of the run `key`: its hash, so the same request is the same id in every pass. PURE.
 * @param key the run's ticket key
 * @param request what the run asked for
 */
export const writerRequestId = (key: string, request: string): string => `${WRITER_REQUEST_PREFIX}${key}:${createHash("sha256").update(request.trim()).digest("hex")}`;

/**
 * `value` as the name of who asked: one short line. THROWS a sentence naming the limit when it is none.
 * @param value the `agent` a request carries
 */
export function agentName(value: unknown): string {
  if (!isNameOfOneLine(value)) throw new Error(`agent must be one line of at most ${AGENT_CHARS} characters naming who asked`);
  return value.trim();
}

/**
 * Whether `value` is text of one line, of 1 to {@link AGENT_CHARS} characters once trimmed. PURE.
 * @param value what a request names as its `agent`
 */
const isNameOfOneLine = (value: unknown): value is string => typeof value === "string" && /^[^\r\n]{1,}$/.test(value.trim()) && value.trim().length <= AGENT_CHARS;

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

/**
 * Queue `ask` as a quick request with auto placement, stamped with who asked, unless {@link agentFilingHold} holds it (a request a person released is held only by a full tracker). THROWS when the machine names no
 * `tickets.writer`, or when queueing is refused (three requests are unfinished already).
 * @param board what queueing needs of a board
 * @param ask the request
 */
export function queueAgentWriterRequest(board: AgentQueue, ask: AgentAsk): AgentQueued {
  const { settings, store } = board;
  if (settings.writer === null) throw new Error("this machine names no tickets.writer, so it writes no tickets: name one in the host file");
  const queue = store.get();
  const dailyCap = ask.released === true ? Infinity : settings.filing.dailyCap;
  const held = agentFilingHold({ ledger: ask.ledger, requestedToday: agentRequestsToday(settings.stateDir, board.now()), trackerFull: ask.trackerFull, dailyCap, now: board.now() });
  const saved = board.choice();
  const run = { request: ask.request, mode: "quick", placement: "auto", form: {}, model: saved.writerModel ?? settings.writer.model, effort: saved.writerEffort ?? settings.writer.effort, agent: ask.agent } as const;
  return held === null ? { id: queued(board, queue, run) } : { held };
}

/**
 * Queue the writer run `run` on `queue` under a new id, and wake the pool. Answers the id.
 * @param board what queueing needs of a board
 * @param queue the queue as it stands
 * @param run the run, with no id yet
 */
function queued(board: AgentQueue, queue: Queue, run: Omit<Parameters<typeof queueWriter>[1], "id">): string {
  const at = board.now();
  const id = freshId(queue, at);
  board.store.set(queueWriter(queue, { ...run, id }, at));
  logAgentRequest(board.settings.stateDir, id, at);
  board.wake();
  return id;
}

/**
 * The id of a new request made at `at`: `w` and the time in base 36, as a person's request has, with a count after it when another request of the queue was made in the same millisecond. PURE.
 * @param queue the queue the request goes into
 * @param at the time (ms)
 */
export function freshId(queue: Queue, at: number): string {
  const taken = new Set((queue.writers ?? []).map(({ id }) => id));
  const base = `w${at.toString(36)}`;
  return [base, ...Array.from({ length: taken.size }, (_, index) => `${base}-${index + 2}`)].find((id) => !taken.has(id)) ?? base;
}

