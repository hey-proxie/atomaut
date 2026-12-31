/** The options of a TelegramSendError: the HTTP status and the retry wait Telegram asked for, when it gave them. */
export type TelegramSendErrorOptions = { status?: number; retryAfter?: number; cause?: unknown };
