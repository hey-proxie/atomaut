/** The options a fake Telegram is built with: whether the API answers ok. */
export type FakeTelegramOptions = { ok?: boolean; };

/** One call a fake Telegram received: the URL it was sent to, and the JSON body it carried. */
export type TelegramCall = { url: string; body: any; };

/** A fake Telegram: its fetch, and the calls made through it. */
export type FakeTelegram = { fetch: typeof fetch; calls: TelegramCall[]; };
