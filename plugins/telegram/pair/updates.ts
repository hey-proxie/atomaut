import type { Secret } from "../../../src/messaging/providers/secret.types.ts";
import type { RawUpdate, TelegramBody } from "../wire.types.ts";
import type { GetUpdatesInput, UpdatesFromOptions, UpdatesPoll } from "./updates.types.ts";

/**
 * One `getUpdates` call.
 * @param given the Telegram access the polls use
 * @param given.token the bot's token, kept secret
 * @param given.fetch the fetch the polls use
 * @param given.apiBase the address of the Telegram API
 * @param given.signal the signal that cancels a poll, if any
 * @param given.redactingFetch wraps fetch so the token is redacted from what it reports
 */
export function updatesFrom({ token, fetch: fetchImpl, apiBase, signal, redactingFetch }: UpdatesFromOptions): UpdatesPoll {
  const guarded = redactingFetch(fetchImpl, token);
  return (offset, timeoutSeconds) => fetchUpdates({ guarded, token, apiBase, signal, offset, timeoutSeconds });
}

/**
 * One `getUpdates` call through `guarded`: the updates Telegram answered with, or a failure that names no token.
 * @param given the call's fetch, token, API address, cancelling signal, offset and time limit
 * @param given.guarded the guarded fetch the call goes through
 * @param given.token the bot's token
 * @param given.apiBase the Bot API's base address
 * @param given.signal the signal that cancels the call
 * @param given.offset the update offset to ask from
 * @param given.timeoutSeconds how long Telegram holds the poll open
 */
async function fetchUpdates({ guarded, token, apiBase, signal, offset, timeoutSeconds }: GetUpdatesInput): Promise<unknown[]> {
  const body = { timeout: timeoutSeconds, allowed_updates: ["message"], ...(offset !== undefined && { offset }) };
  const response = await guarded(`${apiBase}/bot${token.reveal()}/getUpdates`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal,
  });
  const parsed = await jsonOrEmpty(response);
  if (response.ok && parsed.ok === true && Array.isArray(parsed.result)) return parsed.result;
  throw getUpdatesError(token, response.status, parsed);
}

const isBody = (body: unknown): body is TelegramBody => body !== null && typeof body === "object";

/**
 * The JSON body of an answer, or `{}` when there is none to read.
 * @param response the answer to read
 */
async function jsonOrEmpty(response: Response): Promise<TelegramBody> {
  try {
    const body: unknown = await response.json();
    return isBody(body) ? body : {};
  } catch {
    return {};
  }
}

function getUpdatesError(token: Secret, status: number, parsed: TelegramBody): Error {
  const hint = status === 409 ? " (another process is polling this bot: stop the listener first)" : "";
  return new Error(token.scrub(`telegram getUpdates failed: ${parsed.error_code ?? status} ${parsed.description ?? "no description"}${hint}`));
}

/**
 * There is an update to read: every entry but `null` and `undefined`, whose fields could not be asked for.
 * @param update one entry of what Telegram answered
 */
export const isRawUpdate = (update: unknown): update is RawUpdate => update !== null && update !== undefined;

/**
 * The offset that confirms everything seen so far.
 * @param batch the updates polled so far
 * @param offset the offset the poll started from
 */
export function nextOffset(batch: unknown[], offset: number | undefined): number | undefined {
  let next = offset;
  for (const update of batch) next = Math.max(next ?? 0, updateIdOf(update) + 1);
  return next;
}

/**
 * The id of an update, `NaN` when it names none.
 * @param update one update from Telegram
 * @throws {TypeError} when the entry is no update at all
 */
function updateIdOf(update: unknown): number {
  if (!isRawUpdate(update)) throw new TypeError(`telegram getUpdates answered ${String(update)} as an update`);
  return Number(update.update_id);
}
