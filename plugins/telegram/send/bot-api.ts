/**
 * The token is in the URL (`/bot<token>/`), so every `fetch` goes through `redactingFetch`, and every line this module logs or throws is scrubbed again by the secret's own value.
 */
import type { RetryFlag, Wire } from "./bot-api.types.ts";
import { attempt } from "./http-attempt.ts";
import { isNotModified, type TelegramSendError } from "./send-error.ts";

export const TELEGRAM_API = "https://api.telegram.org";

const MS_PER_SECOND = 1000;
const TOO_MANY_REQUESTS = 429;
const CLIENT_ERROR_FLOOR = 400;
const SERVER_ERROR_FLOOR = 500;
/** A `retry_after` longer than this is not waited for inside a tick: the send fails, the ledger records it, and the next tick tries. */
const MAX_RETRY_WAIT_SECONDS = 60;

/**
 * One call, retried ONCE and only when Telegram says 429 and says when.
 * Returns Telegram's `result`
 * An edit that changes nothing is not a failure, so it is not logged as one: a "refused by Telegram" line for it would be a lie.
 * @param wire the HTTP calls of the provider
 * @param method the Bot API method
 * @param payload what is posted
 */
export async function callOnce(wire: Wire, method: string, payload: Record<string, unknown>): Promise<unknown> {
  const first = await attempt(wire, method, payload);
  if (first.ok) return first.result;
  if (isNotModified(first.error)) throw first.error;
  const { status, retryAfter } = first.error;
  if (status !== TOO_MANY_REQUESTS || retryAfter === undefined || retryAfter > MAX_RETRY_WAIT_SECONDS) throw refused(wire, first.error, { retried: false });
  wire.note(`telegram: 429, waiting ${retryAfter}s as Telegram asked, then sending once more`);
  await wire.sleep(retryAfter * MS_PER_SECOND);
  const second = await attempt(wire, method, payload);
  if (second.ok) return second.result;
  throw refused(wire, second.error, { retried: true });
}

/**
 * Logs a failure, with whether the one retry was spent, and hands the error back to throw.
 * @param wire the HTTP calls of the provider
 * @param wire.note where the failure line goes
 * @param error the failure to log
 * @param options the retry that was spent, or not
 * @param options.retried whether the one retry was spent
 */
export function refused({ note }: Wire, error: TelegramSendError, { retried }: RetryFlag) {
  const status = error.status ?? 0;
  const kind = status >= CLIENT_ERROR_FLOOR && status < SERVER_ERROR_FLOOR ? "refused by Telegram" : "failed";
  note(`telegram: ${kind}, ${retried ? "still failing after the one retry" : "not retried"}: ${error.message}`);
  return error;
}
