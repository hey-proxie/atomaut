import type { Secret } from "../../../src/messaging/providers/secret.types.ts";
import type { TelegramApiError } from "../telegram-api-error.ts";
import { TelegramCallError } from "../telegram-call-error.ts";
import type { TelegramBody } from "../wire.types.ts";
import type { Caller, CallerOptions, CallMethodInput } from "./bot-caller.types.ts";
import { CONFLICT, conflictMessage, PollConflictError } from "./conflict-error.ts";

/** A request that outlives the long poll by more than this has lost its connection, and is abandoned rather than awaited forever. */
export const REQUEST_SLACK_MS = 10_000;

/**
 * One Telegram Bot API method, as a function. Every failure is scrubbed of the token and carries the status.
 * The token is in the URL, so every request goes through `redactingFetch`.
 * @param given the token, the fetch seam, the API base and the redacting fetch
 * @param given.token the bot token
 * @param given.fetch the fetch the requests are sent with
 * @param given.apiBase the Bot API's base address
 * @param given.redactingFetch the fetch that scrubs the token from what it sends
 */
export function callerFor({ token, fetch: fetchImpl, apiBase, redactingFetch }: CallerOptions): Caller {
  const guarded = redactingFetch(fetchImpl, token);
  return (method, payload, options) => callMethod({ guarded, token, apiBase, method, payload, options });
}

async function callMethod({ guarded, token, apiBase, method, payload, options = {} }: CallMethodInput): Promise<unknown> {
  const { signal, timeoutMs = REQUEST_SLACK_MS } = options;
  const limit = AbortSignal.timeout(timeoutMs);
  const response = await guarded(`${apiBase}/bot${token.reveal()}/${method}`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload),
    signal: signal === undefined ? limit : AbortSignal.any([signal, limit]),
  });
  const body = await readBody(response);
  if (response.ok && body.ok === true) return body.result;
  throw failureOf({ token, method, status: response.status, body });
}

function failureOf({ token, method, status, body }: { token: Secret; method: string; status: number; body: Awaited<ReturnType<typeof readBody>>; }): TelegramApiError {
  const code = Number(body.error_code ?? status);
  const description = typeof body.description === "string" ? body.description : "no description";
  if (code === CONFLICT) return new PollConflictError(token.scrub(conflictMessage(code, description)));
  return new TelegramCallError(token.scrub(`telegram ${method} failed: ${code} ${description}`), { status: code });
}

const isBody = (body: unknown): body is TelegramBody => body !== null && typeof body === "object";

/**
 * Returns the JSON body, or `{}` when there is none to read.
 * Telegram's own failures are JSON; a proxy's error page is not, and the status alone then says what happened.
 * @param response the answer from Telegram, or a stand-in for it
 */
async function readBody(response: Response): Promise<TelegramBody> {
  try {
    const body: unknown = await response.json();
    return isBody(body) ? body : {};
  } catch {
    return {};
  }
}
