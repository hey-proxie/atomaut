import type { Secret } from "../../../src/messaging/providers/secret.types.ts";
import type { TelegramBody } from "../wire.types.ts";
import type { Wire } from "./bot-api.types.ts";
import type { Attempted, FailedAttempt, FetchResponse, PostInput, Responded } from "./http-attempt.types.ts";
import { TelegramSendError } from "./send-error.ts";

/** A request with no answer by then is abandoned and reported as a failure: without it a hung connection holds the send until the process is killed. */
export const REQUEST_TIMEOUT_MS = 30_000;

/**
 * One HTTP attempt over `wire`.
 * @param wire the HTTP calls of the provider
 * @param method the Bot API method
 * @param payload what is posted
 */
export async function attempt(wire: Wire, method: string, payload: Record<string, unknown>): Promise<Attempted> {
  const sent = await request(wire, method, payload);
  return "response" in sent ? answerOf(sent.response, wire.token, method) : sent;
}

/**
 * The HTTP request of one attempt at `method` with `payload`, sent by `guardedFetch` to `apiBase` with the `token` and a `deadline`: the response, or the failure of a request that got none.
 * A request with no answer is a send failure like any other, so it is logged (`refused`) and annotated (`partial`).
 * @param wire the HTTP calls of the provider
 * @param wire.token the bot's token, to build the URL and scrub failures
 * @param wire.guardedFetch the fetch the request goes through
 * @param wire.apiBase the address of the Bot API
 * @param wire.deadline the request's clock
 * @param method the Bot API method
 * @param payload what is posted
 */
async function request({ token, guardedFetch, apiBase, deadline }: Wire, method: string, payload: Record<string, unknown>): Promise<Responded | FailedAttempt> {
  try {
    return { response: await postMethod({ wire: { token, guardedFetch, apiBase, deadline }, method, payload }) };
  } catch (error) {
    const reason = Error.isError(error) ? error.message : String(error);
    return { ok: false, error: new TelegramSendError(token.scrub(`telegram ${method} failed: no response: ${reason}`)) };
  }
}

async function postMethod({ wire, method, payload }: PostInput): Promise<FetchResponse> {
  const url = `${wire.apiBase}/bot${wire.token.reveal()}/${method}`;
  const init = { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload), signal: wire.deadline(REQUEST_TIMEOUT_MS) };
  return wire.guardedFetch(url, init);
}

/**
 * What Telegram's `response` to `method` says, with the `token` scrubbed from a failure. A failure is described by Telegram's own status and description, which are Telegram's text and not the request's.
 * @param response what the fetch answered
 * @param token the bot's token, to scrub from a failure
 * @param method the Bot API method
 */
async function answerOf(response: FetchResponse, token: Secret, method: string): Promise<Attempted> {
  const body = await readBody(response);
  if (response.ok && body.ok === true) return { ok: true, result: body.result ?? {} };
  const status = Number(body.error_code ?? response.status);
  const description = typeof body.description === "string" ? body.description : "no description";
  const error = new TelegramSendError(token.scrub(`telegram ${method} failed: ${status} ${description}`), { status, retryAfter: retryAfterOf(body, response) });
  return { ok: false, error };
}

const isBody = (body: unknown): body is TelegramBody => body !== null && typeof body === "object";

/**
 * Returns the JSON body, or `{}` when there is none to read. Telegram's own failures are JSON; a proxy's error page is not, and the status alone then says what happened.
 * @param response the answer to read
 */
async function readBody(response: Response): Promise<TelegramBody> {
  try {
    const body: unknown = await response.json();
    return isBody(body) ? body : {};
  } catch {
    return {};
  }
}

function retryAfterOf(body: TelegramBody, response: Response): number | undefined {
  const fromBody = Number(body.parameters?.retry_after);
  if (Number.isFinite(fromBody) && fromBody >= 0) return fromBody;
  const fromHeader = Number(response.headers?.get?.("retry-after"));
  return Number.isFinite(fromHeader) && fromHeader >= 0 ? fromHeader : undefined;
}
