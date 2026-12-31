import type { TelegramSendErrorOptions } from "./send-error.types.ts";

const BAD_REQUEST = 400;

/** What Telegram answers when an edit changes nothing: the markup it is asked to remove is already gone, or the text is the text. Either way it is the state asked for. */
const NOT_MODIFIED = /message is not modified/i;

export class TelegramSendError extends Error {
  declare status?: number;
  declare retryAfter?: number;
  /**
   * `message` is already scrubbed.
   * @param message the failure's text, with the token already scrubbed
   * @param options the HTTP status and the retry wait Telegram asked for, when it gave them
   * @param options.status the HTTP status Telegram answered with
   * @param options.retryAfter the seconds Telegram asked the sender to wait
   */
  constructor(message: string, options: TelegramSendErrorOptions = {}) {
    super(message, options);
    this.name = "TelegramSendError";
    this.status = options.status;
    this.retryAfter = options.retryAfter;
  }
}

/**
 * Whether the failure is Telegram's 400 "message is not modified", the state an edit asked for.
 * @param error the failure to test
 */
export function isNotModified(error: unknown): boolean {
  return error instanceof TelegramSendError && error.status === BAD_REQUEST && NOT_MODIFIED.test(error.message);
}
