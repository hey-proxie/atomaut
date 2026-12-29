/** The options a fake Telegram is built with: whether the API answers ok. */
export type FakeTelegramOptions = { ok?: boolean; };

/** One call a fake Telegram received: the URL it was sent to, and the JSON body it carried. */
export type TelegramCall = { url: string; body: SentBody; };

/** The body of a Telegram call, cut to what the tests read. */
export type SentBody = { chat_id?: number | string; text?: string; reply_parameters?: { message_id?: number } };

/** A fake Telegram: its fetch, and the calls made through it. */
export type FakeTelegram = { fetch: typeof fetch; calls: TelegramCall[]; };
