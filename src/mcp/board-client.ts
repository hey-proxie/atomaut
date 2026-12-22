// @ts-check
// module: `atomaut mcp`'s one way to the board (A11-467) -- the running instance's own HTTP API, with its key, and its page's own route that mints a pairing code (A11-480)
//
// NO SECOND SOURCE OF TRUTH. The server keeps no state and reads no file of the board's but two: the host file, for the instance's ports, its board's and its page's (`readTicketSettings`, as `ticket:remote-info` reads it), and the key, from its
// mode-600 file (`readBoardKey`, which refuses a file another user owns or can read). Every answer is a call to the instance, sent as a script on this machine sends one: to 127.0.0.1, with the key in `x-ticket-token`
// (`server.ts`'s header comment). It never reads `queue.json`, the journal or the tracker itself.
//
// A REFUSAL IS THE BOARD'S OWN SENTENCE. A route that says no answers `{ error }` with a 4xx or 5xx; that sentence is what the tool answers, never a rewording, so an agent reads the reason the page would show.
import { boardKeyPath, readBoardKey } from "../ticket-mode/board-key.ts";
import { readTicketSettings } from "../ticket-mode/settings.ts";
import { BoardPending, footnote } from "./board-pending.ts";
import { BoardUnreachable } from "./board-unreachable.ts";

export { BoardPending, BoardUnreachable };

/** A call the board answered with an error: its status and its own sentence. */
export class BoardRefusal extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** How long a call may take, when it is not {@link CALL_MS}: the doctor's read waits for the doctor, which takes minutes (A11-504), and a review's write for a reviewer to start (HEY-5). */
export type CallOptions = Readonly<{
  timeoutMs?: number;
  /** A write the board answers in time (HEY-272): it may answer "not yet", which is thrown as {@link BoardPending}, and finish it itself. */
  accepts?: boolean;
}>;

/** What the tools ask of the board: a read, and a write with a JSON body. Each answers the route's JSON, or throws {@link BoardRefusal} or {@link BoardUnreachable}. */
export type BoardClient = Readonly<{
  read(path: string, options?: CallOptions): Promise<unknown>;
  send(path: string, body: Readonly<Record<string, unknown>>, options?: CallOptions): Promise<unknown>;
}>;

/** How long one call may take before it is given up as not answering, unless the call names its own. */
export const CALL_MS = 20_000;
/** How long the board is asked to answer a write within: under {@link CALL_MS}, so it always speaks before the client gives up. */
export const ANSWER_WITHIN_MS = 12_000;
/** How long the board has to answer whether it runs at all. */
const HEALTH_MS = 2_000;
const ACCEPTED = 202;
const MS_PER_SECOND = 1_000;

type Fetch = (url: string, init: RequestInit) => Promise<Response>;

/** Which of this machine's services a client calls, in the words its unreachable sentence uses: what it is, and the command that runs it. */
export type Service = Readonly<{ what: string; command: string }>;

/** The board's API, `ticket:serve`: every tool's service but `pair_code`'s. */
export const BOARD_SERVICE: Service = { what: "the board", command: "atomaut ticket:serve" };

/** The board's page, `ticket:ui` (A11-480): the one service that mints a code that pairs a browser with the page, and holds it. */
export const PAGE_SERVICE: Service = { what: "the board's page", command: "atomaut ticket:ui" };

/** How a client calls: through `request` (fetch, or a test's), to `service` (the board's API unless named). */
export type ClientOptions = Readonly<{ request?: Fetch; service?: Service }>;

/** The clients this machine's instance is called through, each with the same key: its board's API, and its page (A11-480). */
export type BoardClients = Readonly<{ board: BoardClient; page: BoardClient }>;

/** The clients of this machine's instance: their ports from the host file `env` names, the key from its file. THROWS the reader's own sentence when either cannot be read. */
export function readBoardClients(env: Record<string, string | undefined> = process.env): BoardClients {
  const settings = readTicketSettings(env);
  const key = readBoardKey(boardKeyPath(settings.stateDir));
  return { board: boardClientOf(settings.port, key), page: boardClientOf(settings.uiPort, key, { service: PAGE_SERVICE }) };
}

/** A client of the instance's service on `port` that sends `key`, calling through `request` to `service`. */
export function boardClientOf(port: number, key: string, { request = fetch, service = BOARD_SERVICE }: ClientOptions = {}): BoardClient {
  const base = `http://127.0.0.1:${port}`;
  async function call(method: "GET" | "POST", path: string, body?: Readonly<Record<string, unknown>>, { timeoutMs = CALL_MS, accepts }: CallOptions = {}): Promise<unknown> {
    const send = (): Promise<Response> => request(`${base}${path}${accepts === true ? `?answerWithin=${ANSWER_WITHIN_MS}` : ""}`, {
      method, signal: AbortSignal.timeout(timeoutMs),
      headers: { "x-ticket-token": key, ...(body === undefined ? {} : { "content-type": "application/json" }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const running = (): Promise<unknown> => request(`${base}/api/health`, { method: "GET", signal: AbortSignal.timeout(HEALTH_MS), headers: { "x-ticket-token": key } });
    const response = await responseOrUnreachable(send, { service, base, running, method, timeoutMs });
    if (!response.ok) throw await refusalOf(response);
    return answerOf(response);
  }
  return { read: (path, options) => call("GET", path, undefined, options), send: (path, body, options) => call("POST", path, body, options) };
}

/** The JSON of a `response` that did not fail; THROWS {@link BoardPending} with the board's sentence for a write it has not finished. */
async function answerOf(response: Response): Promise<unknown> {
  const said = await response.json() as unknown;
  if (response.status === ACCEPTED) throw new BoardPending((said as { notYet: string }).notYet);
  noteAccepted(said);
  return said;
}

/** When a write that was answered "not yet" was accepted and ended, as `said`, the answer to its repeat, has it. */
function noteAccepted(said: unknown): void {
  const accepted = (said as { accepted?: { at: number; finishedAt: number } } | null)?.accepted;
  const clock = (at: number): string => new Date(at).toTimeString().slice(0, "00:00".length);
  if (accepted !== undefined) footnote(`(accepted at ${clock(accepted.at)}, finished at ${clock(accepted.finishedAt)})`);
}

/** One call that may get no response: whom it is to, how to ask whether that runs, and how long it is given. */
type Unanswered = Readonly<{ service: Service; base: string; running: () => Promise<unknown>; method: "GET" | "POST"; timeoutMs: number }>;

/** What `send` answers; THROWS {@link BoardUnreachable} when it gets no response, saying of the call `to` whether its service answers at all (HEY-272). */
async function responseOrUnreachable(send: () => Promise<Response>, to: Unanswered): Promise<Response> {
  try {
    return await send();
  } catch (error) {
    throw new BoardUnreachable(await unansweredSentence(error, to));
  }
}

/** Why a call `to` a service got no response for `error`: it is not answering, or, for one that runs, it did not finish in time. */
async function unansweredSentence(error: unknown, to: Unanswered): Promise<string> {
  const { service, base, method, timeoutMs } = to;
  if (await isOnlySlow(error, to.running)) {
    const next = method === "GET" ? "Try again." : "It may still finish it: read the ticket before you send it again.";
    return `${service.what} is running but did not finish this in ${timeoutMs / MS_PER_SECOND} s. ${next}`;
  }
  const cause = (error as { cause?: { code?: string } })?.cause?.code ?? (error as Error)?.message ?? String(error);
  return `${service.what} at ${base} is not answering (${cause}): is ${service.command} running?`;
}

/** Whether `error` is the call's own time running out, and the service answers anything at all to `running`. */
async function isOnlySlow(error: unknown, running: Unanswered["running"]): Promise<boolean> {
  const name = (error as Error)?.name;
  if (name !== "TimeoutError" && name !== "AbortError") return false;
  return running().then(() => true, () => false);
}

/** The sentence a failed `response` carries: its `error`, else its text, else its status. */
async function refusalOf(response: Response): Promise<BoardRefusal> {
  const text = await response.text().catch(() => "");
  noteAccepted(parsedOrNull(text));
  const said = errorSentenceOf(text);
  return new BoardRefusal(response.status, said === "" ? `the board answered ${response.status}` : said);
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
    const parsed = JSON.parse(text) as { error?: unknown };
    return typeof parsed?.error === "string" ? parsed.error : text.trim();
  } catch {
    return text.trim();
  }
}

/** The sentence an agent is answered with for a call that failed with `error`: the board's own, or why it was not reached. */
export const failureText = (error: unknown): string => String((error as Error)?.message ?? error);
