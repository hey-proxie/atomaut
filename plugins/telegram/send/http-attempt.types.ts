import type { PostWire } from "./bot-api.types.ts";
import type { TelegramSendError } from "./send-error.ts";

/** A failed attempt: the error it failed with. */
export type FailedAttempt = { ok: false; error: TelegramSendError; };

/** What one attempt came to: Telegram's `result`, or the failure. */
export type Attempted = FailedAttempt | { ok: true; result: unknown; };

/** The fetch answer of one request, as Telegram's Bot API gave it. */
export type FetchResponse = Awaited<ReturnType<typeof fetch>>;

/** A request that got an answer, or the failure of one that got none. */
export type Responded = { response: FetchResponse };

/** The input of one HTTP request: the wire it goes through, the Bot API method, and what is posted. */
export type PostInput = { wire: PostWire; method: string; payload: Record<string, unknown>; };
