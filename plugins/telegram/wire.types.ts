/** What crosses the wire between this plugin and the Bot API, cut to the fields read. Everything Telegram sends is unchecked until the read that uses it. */

/** A body Telegram, or a proxy in front of it, answered with. */
export type TelegramBody = { ok?: unknown; result?: unknown; error_code?: unknown; description?: unknown; parameters?: { retry_after?: unknown } };

/** An update as `getUpdates` answers it. */
export type RawUpdate = { update_id?: unknown; message?: RawMessage; callback_query?: { id?: unknown } };

/** The message of an update. */
export type RawMessage = { from?: { id?: unknown }; chat?: { id?: unknown; type?: unknown }; text?: unknown };

/** What `sendMessage` answers as its result. */
export type SentResult = { message_id?: unknown };

/** One button of an inline keyboard as it is posted. */
export type PostedButton = { text: string; callback_data: string };

/** The body of a posted Bot API method, as a test's fake Telegram reads it back. */
export type PostedBody = {
  chat_id?: number | string; text?: string; message_id?: number; offset?: number; timeout?: number; allowed_updates?: string[]; disable_notification?: boolean;
  parse_mode?: string; callback_query_id?: string; reply_parameters?: { message_id?: number }; reply_markup?: { inline_keyboard: PostedButton[][] };
};
