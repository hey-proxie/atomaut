import { REQUEST_SLACK_MS } from "./bot-caller.ts";
import type { Caller } from "./bot-caller.types.ts";
import { MS_PER_SECOND } from "./duration-units.ts";
import type { Batch, PollRequest, UpdateIdCarrier } from "./long-poll.types.ts";

/** How long Telegram holds one `getUpdates` open when nothing arrives. */
export const LONG_POLL_SECONDS = 50;

/**
 * `my_chat_member` and `channel_post` are for `chat-seen`, so the listener learns the id of a channel the bot is added to.
 * The core records them as `noted` and never acts on either, and a `noted` is never a chat to leave.
 */
export const ALLOWED_UPDATES = Object.freeze(["message", "callback_query", "my_chat_member", "channel_post"]);

export async function pollUnlessAborted(call: Caller, given: Parameters<typeof longPoll>[1], listenSeconds: number): Promise<Batch> {
  if (given.signal?.aborted) return { updates: [], cursor: given.cursor };
  return longPoll(call, given, listenSeconds);
}

/**
 * One long poll of `listenSeconds` through `call`, from the `cursor` given; aborting the `signal` ends it with nothing.
 * Only the listener may call this: a second `getUpdates` caller is a 409.
 * An abort rejects the fetch, which is the shutdown working, not a failure to back off from.
 * @param call the Bot API caller the poll goes through
 * @param given the offset to ask from, and the signal that ends the poll
 * @param given.cursor the offset to ask from; undefined asks for whatever Telegram still holds
 * @param given.signal aborts the poll, which then returns with nothing
 * @param listenSeconds how long Telegram holds the poll open
 */
async function longPoll(call: Caller, { cursor, signal }: PollRequest, listenSeconds: number): Promise<Batch> {
  const payload = { timeout: listenSeconds, allowed_updates: ALLOWED_UPDATES, ...(cursor !== undefined && { offset: cursor }) };
  try {
    const updates = await call("getUpdates", payload, { signal, timeoutMs: listenSeconds * MS_PER_SECOND + REQUEST_SLACK_MS });
    return { updates: Array.isArray(updates) ? updates : [], cursor: nextCursor(Array.isArray(updates) ? updates : [], cursor) };
  } catch (error) {
    if (signal?.aborted) return { updates: [], cursor };
    throw error;
  }
}

/**
 * Returns the offset that confirms everything seen: the last id plus one, never lower than before.
 * @param updates the updates a poll returned
 * @param cursor the offset the poll asked from
 */
export function nextCursor(updates: unknown[], cursor: number | undefined): number | undefined {
  const ids = updates.map((update) => (update as UpdateIdCarrier | undefined)?.update_id).filter(Number.isSafeInteger) as number[];
  return ids.length === 0 ? cursor : Math.max(cursor ?? 0, ...ids.map((id) => id + 1));
}
