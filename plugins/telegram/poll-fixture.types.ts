import type { PostedBody, TelegramBody } from "./wire.types.ts";

/** One request the fake Telegram was sent: its method, JSON body and URL. */
export type Request = { method: string; body: PostedBody; url: string };

/** The answer the fake gives a call: a reply, a failure, or `"ok"` as an ordinary answer in the middle of a script. */
export type Reply = Error | "ok" | { status: number; body: TelegramBody };

/** The settings of a fake Telegram: the updates it holds, the scripted first answers, and the call after which a run is stopped. */
export type FakeTelegramOptions = { updates?: FixtureUpdate[]; script?: Reply[]; stopAfter?: number; };


/** An update the fake Telegram holds: its id, and the one payload, under its kind's name. */
export type FixtureUpdate = { update_id: number; message?: object; callback_query?: object; my_chat_member?: object; channel_post?: object; edited_message?: object };
