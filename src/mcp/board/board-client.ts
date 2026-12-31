// @ts-check
import { boardKeyPath, readBoardKey } from "../../ticket-mode/remote-access/board-key.ts";
import { readTicketSettings } from "../../ticket-mode/settings/host-file-reading.ts";
import type { AcceptedMark, BoardClient, BoardClients, CallSpec, ClientOptions, ErrorBody, ErrorWithCause, NotYetAnswer, SendOnce, Service, Unanswered } from "./board-client.types.ts";
import { BoardPendingError, footnote } from "./board-pending.ts";
import { BoardUnreachableError } from "./board-unreachable.ts";

export { BoardUnreachableError } from "./board-unreachable.ts";

/** A call the board answered with an error: its status and its own sentence. */
export class BoardRefusalError extends Error {
  override name = "BoardRefusalError";
  readonly status: number;
  constructor(status: number, message: string, options?: ErrorOptions) {
    super(message, options);
    this.status = status;
  }
}

/** How long one call may take before it is given up as not answering, unless the call names its own. */
export const CALL_MS = 20_000;
/** How long the board is asked to answer a write within: under {@link CALL_MS}, so it always speaks before the client gives up. */
export const ANSWER_WITHIN_MS = 12_000;
/** How long the board has to answer whether it runs at all. */
const HEALTH_MS = 2000;
const ACCEPTED = 202;
const MS_PER_SECOND = 1000;

/** The board's API, `ticket:serve`: every tool's service but `pair_code`'s. */
export const BOARD_SERVICE: Service = { what: "the board", command: "atomaut ticket:serve" };

/** The board's page, `ticket:ui` (A11-480): the one service that mints a code that pairs a browser with the page, and holds it. */
export const PAGE_SERVICE: Service = { what: "the board's page", command: "atomaut ticket:ui" };

/**
 * The clients of this machine's instance: their ports from the host file `environment` names, the key from its file. THROWS the reader's own sentence when either cannot be read.
 * The key comes from its mode-600 file, which `readBoardKey` refuses when another user owns or can read it.
 * @param environment the environment the host file is named in, `process.env` by default
 */
export function readBoardClients(environment: Record<string, string | undefined> = process.env): BoardClients {
  const settings = readTicketSettings(environment);
  const key = readBoardKey(boardKeyPath(settings.stateDir));
  return { board: boardClientOf(settings.port, key), page: boardClientOf(settings.uiPort, key, { service: PAGE_SERVICE }) };
}

/**
 * A client of the instance's service on `port` that sends `key`, calling through `request` to `service`.
 * It keeps no state and never reads `queue.json`, the journal or the tracker, so every answer is the running instance's.
 */
export function boardClientOf(port: number, key: string, { request = fetch, service = BOARD_SERVICE }: ClientOptions = {}): BoardClient {
  const base = `http://127.0.0.1:${port}`;
  const exchange = { base, key, request, service };
  return {
    read: (path, options = {}) => callBoard({ ...exchange, method: "GET", path, options }),
    send: (path, body, options = {}) => callBoard({ ...exchange, method: "POST", path, body, options }),
  };
}

async function callBoard({ base, key, request, service, method, path, body, options: { timeoutMs = CALL_MS, accepts } }: CallSpec): Promise<unknown> {
  const send = (): Promise<Response> => request(`${base}${path}${accepts === true ? `?answerWithin=${ANSWER_WITHIN_MS}` : ""}`, {
    method, signal: AbortSignal.timeout(timeoutMs),
    headers: { "x-ticket-token": key, ...(body !== undefined && { "content-type": "application/json" }) },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  const running = (): Promise<unknown> => request(`${base}/api/health`, { method: "GET", signal: AbortSignal.timeout(HEALTH_MS), headers: { "x-ticket-token": key } });
  const response = await responseOrUnreachable(send, { service, base, running, method, timeoutMs });
  if (!response.ok) throw await refusalOf(response);
  return answerOf(response);
}

/** The JSON of a `response` that did not fail; THROWS {@link BoardPendingError} with the board's sentence for a write it has not finished. */
async function answerOf(response: Response): Promise<unknown> {
  const said = await response.json() as unknown;
  if (response.status === ACCEPTED) throw new BoardPendingError((said as NotYetAnswer).notYet);
  noteAccepted(said);
  return said;
}

/** When a write that was answered "not yet" was accepted and ended, as `said`, the answer to its repeat, has it. */
function noteAccepted(said: unknown): void {
  const accepted = (said as AcceptedMark | null)?.accepted;
  if (accepted !== undefined) footnote(`(accepted at ${clockOf(accepted.at)}, finished at ${clockOf(accepted.finishedAt)})`);
}

/** The local time of `at`, as HH:MM. PURE. */
const clockOf = (at: number): string => new Date(at).toTimeString().slice(0, "00:00".length);

/** What `send` answers; THROWS {@link BoardUnreachableError} when it gets no response, saying of the call `to` whether its service answers at all (HEY-272). */
async function responseOrUnreachable(send: SendOnce, to: Unanswered): Promise<Response> {
  try {
    return await send();
  } catch (error) {
    throw new BoardUnreachableError(await unansweredSentence(error, to));
  }
}

/** Why a call `to` a service got no response for `error`: it is not answering, or, for one that runs, it did not finish in time. */
async function unansweredSentence(error: unknown, to: Unanswered): Promise<string> {
  const { service, base, method, timeoutMs } = to;
  if (await isOnlySlow(error, to.running)) {
    const next = method === "GET" ? "Try again." : "It may still finish it: read the ticket before you send it again.";
    return `${service.what} is running but did not finish this in ${timeoutMs / MS_PER_SECOND} s. ${next}`;
  }
  const cause = (error as ErrorWithCause)?.cause?.code ?? (error as Error)?.message ?? String(error);
  return `${service.what} at ${base} is not answering (${cause}): is ${service.command} running?`;
}

/** Whether `error` is the call's own time running out, and the service answers anything at all to `running`. */
async function isOnlySlow(error: unknown, running: Unanswered["running"]): Promise<boolean> {
  return isTimeoutError(error) && (await isAnsweringAtAll(running));
}

/** Whether `error` is the time of a call running out: a fetch's timeout or abort. PURE. */
const isTimeoutError = (error: unknown): boolean => ["TimeoutError", "AbortError"].includes((error as Error)?.name);

/** Whether the service answers anything at all to `running`, which asks it. */
async function isAnsweringAtAll(running: Unanswered["running"]): Promise<boolean> {
  try {
    await running();
    return true;
  } catch {
    return false;
  }
}

/**
 * The sentence a failed `response` carries: its `error`, else its text, else its status.
 * It is the board's own sentence, never reworded, so an agent reads the reason the page would show.
 */
async function refusalOf(response: Response): Promise<BoardRefusalError> {
  const text = await textOrEmpty(response);
  noteAccepted(parsedOrNull(text));
  const said = errorSentenceOf(text);
  return new BoardRefusalError(response.status, said === "" ? `the board answered ${response.status}` : said);
}

/** The text of a `response`, or the empty text when it cannot be read. */
async function textOrEmpty(response: Response): Promise<string> {
  try {
    return await response.text();
  } catch {
    return "";
  }
}

/** The JSON `text` holds, or null. PURE. */
function parsedOrNull(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** The `error` string of a JSON body; any other `text`, JSON or not, is the reason as it came, trimmed. PURE. */
function errorSentenceOf(text: string): string {
  try {
    const parsed = JSON.parse(text) as ErrorBody;
    return typeof parsed?.error === "string" ? parsed.error : text.trim();
  } catch {
    return text.trim();
  }
}

/** The sentence an agent is answered with for a call that failed with `error`: the board's own, or why it was not reached. */
export const failureText = (error: unknown): string => String((error as Error)?.message ?? error);
