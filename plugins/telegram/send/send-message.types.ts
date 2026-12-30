import type { ChatFor, MessageRouting } from "./audience.types.ts";
import type { Wire } from "./bot-api.types.ts";
import type { KeyboardButton } from "./payload.types.ts";

/** A message to send: its text, whether it is silent, and where it is routed. */
export type SendRequest = { text: string; silent?: boolean; } & MessageRouting;

/** The input of a send: the wire, the chat of each audience, whether there is a channel, and the message. */
export type SendInput = { wire: Wire; chatFor: ChatFor; hasChannel: boolean; message: SendRequest; };

/** What a send came to: the message reference of its first part, and the parts' references and audience. */
export type SendOutcome = { messageRef: string; silent: boolean; messageRefs: string[]; audience: string; };

/** The parts of one send: the wire, the text parts, the chat, the silence, the reply target and the keyboard. */
export type PartsSend = { wire: Wire; parts: string[]; chat: number | string; silent: boolean; replyTo?: string; keyboard: KeyboardButton[][] | undefined; };

/** How far a split message got when a part failed: the part that failed, counted from 0, and how many parts there are. */
export type PartProgress = { index: number; total: number; };
