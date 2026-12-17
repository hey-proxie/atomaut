// @ts-check
/**
 * A run's requests to the ticket writer (HEY-161): `writer-request.json` in its ticket's folder, beside `outcome.json` and `found-on-path.json`. A run never reaches `agent-org mcp`, the board's key or its routes, so it writes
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
import { queueWriter } from "../queue.ts";
import { attempt, messageOf } from "../../lib/attempt.ts";
import type { TicketSettings } from "../settings.ts";
import { WRITER_REQUEST_CHARS } from "../writer-limits.ts";
import { agentFilingHold, type HoldReason } from "./agent-hold.ts";
import { parsedArray, readRunFile } from "./found.ts";
import type { HeldMeta } from "./held.ts";
import { logAgentRequest, agentRequestsToday } from "./agent-requests.ts";
import { type FilingLedger, withFiled } from "./ledger.ts";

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

/** What the filing pass lends to {@link queueRunRequests}: its clock, its lines, the board's queue, its ledger and tracker state, the person's marks, and how it holds a filing and records a change to the ledger. */
export type RequestsPass = Readonly<{
  say: (line: string) => void;
  queue: AgentQueue;
  ledger: () => FilingLedger;
  trackerFull: () => boolean;
  isSettled: (id: string) => boolean;
  isReleased: (id: string) => boolean;
  hold: (id: string, reason: string, meta: HeldMeta) => void;
  record: (change: (ledger: FilingLedger) => FilingLedger) => void;
}>;

/** A request of a run: its id, the run's key, and what it asked for. */
type Asked = Readonly<{ id: string; key: string; request: string }>;

/**
 * Hand each request in the writer-request file of the run `key`, in its ticket's folder `dir`, to the ticket writer, and say each thing in the file that was dropped.
 * @param pass what the filing pass lends
 * @param dir the ticket's folder
 * @param key the run's ticket key
 */
export function queueRunRequests(pass: RequestsPass, dir: string, key: string): void {
  const { requests, skipped } = readWriterRequests(dir, key);
  skipped.forEach((line) => pass.say(`board filing: ${line}`));
  requests.forEach((request) => queueOnce(pass, key, request));
}

/**
 * The request `request` of the run `key`, handed to the ticket writer once: queued as the run's, or held when the daily cap or a full tracker holds it. A machine with no `tickets.writer` queues nothing and says so, and a queue
 * that refuses (three requests are unfinished) leaves the request for the next pass.
 * @param pass what the filing pass lends
 * @param key the run's ticket key
 * @param request what the run asked for
 */
function queueOnce(pass: RequestsPass, key: string, request: string): void {
  const id = writerRequestId(key, request);
  if (pass.isSettled(id)) return;
  if (pass.queue.settings.writer === null) return pass.say(`board filing: ${key} asked for tickets to be written, and this machine names no tickets.writer: nothing is queued`);
  const result = attempt(() => queueAgentWriterRequest(pass.queue, { request: `${request}\n\n${askedBy(key)}`, agent: key, ledger: pass.ledger(), trackerFull: pass.trackerFull(), released: pass.isReleased(id) }));
  if (!result.ok) return pass.say(`board filing: ${key}'s request to the ticket writer was not queued: ${messageOf(result.error)}`);
  settle(pass, { id, key, request }, result.value);
}

/**
 * Record what queueing the request `asked` answered: a hold is held, and a queued request is recorded and said.
 * @param pass what the filing pass lends
 * @param asked the request's id, who asked, and what for
 * @param queued what queueing answered
 */
function settle(pass: RequestsPass, asked: Asked, queued: AgentQueued): void {
  if ("held" in queued) return holdRequest(pass, asked, queued.held);
  pass.record((ledger) => recordedAs(ledger, { id: asked.id, runId: queued.id }, pass.queue.now()));
  pass.say(`board filing: queued ticket-writer request ${queued.id} for ${asked.key}'s run`);
}

/**
 * `ledger` with the request `ids.id` recorded as filed under the writer run `ids.runId`, not counted: the day's cap counts the request through the log of agent requests.
 * @param ledger the filing ledger
 * @param ids the request's id, and the id of the writer run it was queued as
 * @param now the time (ms)
 */
const recordedAs = (ledger: FilingLedger, ids: Readonly<{ id: string; runId: string }>, now: number): FilingLedger =>
  withFiled(ledger, ids.id, { key: ids.runId, now, counted: false });

/**
 * Hold the request of the run `asked.key`, which `why` holds: a `filing-held` signal and an entry of the held filings.
 * @param pass what the filing pass lends
 * @param asked the request's id, who asked, and what for
 * @param why the hold
 */
function holdRequest(pass: RequestsPass, asked: Asked, why: HoldReason): void {
  const title = asked.request.replace(/\s+/g, " ").slice(0, 120);
  pass.hold(asked.id, `${why.text}: would queue the ticket-writer request "${title}" (asked by ${asked.key}'s run)`, { title, runKey: asked.key, why: why.why, escalation: null });
}

/** What a read of one run's file found: its requests, and a line for each thing it had to skip or drop. */
export type RequestsRead = Readonly<{ requests: readonly string[]; skipped: readonly string[] }>;

/**
 * The requests in the run `key`'s file in `dir`, its ticket's folder: none for a folder with no file; a file that is no regular file, is too big or cannot be read is one skip, with the reason.
 * @param dir the ticket's folder
 * @param key the run's ticket key
 */
export function readWriterRequests(dir: string, key: string): RequestsRead {
  const read = readRunFile(join(dir, WRITER_REQUEST_FILE), "requests");
  if (read === null) return { requests: [], skipped: [] };
  return "skip" in read ? { requests: [], skipped: [read.skip] } : parseWriterRequests(read.text, key);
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
export const writerRequestId = (key: string, request: string): string => `writer-request:${key}:${createHash("sha256").update(request.trim()).digest("hex")}`;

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
function freshId(queue: Queue, at: number): string {
  const taken = new Set((queue.writers ?? []).map(({ id }) => id));
  const base = `w${at.toString(36)}`;
  return [base, ...Array.from({ length: taken.size }, (_, index) => `${base}-${index + 2}`)].find((id) => !taken.has(id)) ?? base;
}

