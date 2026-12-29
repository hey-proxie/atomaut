import type { PostedBody } from "./wire.types.ts";

/** A request the fake Telegram received: the URL it was sent to and its JSON body. */
export type RecordedRequest = { url: string; body: PostedBody };

/** The settings of the telegram test provider: the announcements chat, or undefined for one chat. */
export type TelegramWireOptions = { announcementsChatId?: number };

/** A message with text only, as the tests send it. */
export type TextMessage = { text: string };
