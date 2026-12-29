import type { Secret } from "../../src/messaging/providers/secret.types.ts";
import type { RedactingFetch } from "../../src/plugins/manifest.types.ts";
import type { FakeFetchInit, LinePrinter } from "./index.types.ts";
import type { TelegramSendError } from "./send.ts";
import type { TelegramBody } from "./wire.types.ts";

/** One answer a test's fake Telegram gives: a status with its body and headers, a failure, or `"hang"`, which never answers and rejects only when the request's own signal aborts, as a real fetch does. */
export type SendReply = Error | "hang" | { status?: number; body?: TelegramBody; headers?: Record<string, string> };

/** The options of the test harness: the replies the fake gives, in order, and the bot token the provider is built with. */
export type HarnessOptions = { script?: SendReply[]; token?: string; };

/** A deadline the provider asked for: its length in milliseconds, and the controller that aborts it. */
export type DeadlineCall = { ms: number; controller: AbortController; };

/** An action a test runs, which may reject. */
export type AsyncAction = () => Promise<unknown>;

/** What an action threw, kept in an object so that a thrown null still counts as a throw; null when it threw nothing. */
export type ThrownBy = { error: unknown } | null;

/** The part of a fetch call's init the test fake reads: its JSON body and the signal that aborts it. */
export type SendFetchInit = FakeFetchInit & { signal: AbortSignal; };

/** A deadline the provider gives a request: a signal that aborts it after the milliseconds given. */
export type Deadline = (ms: number) => AbortSignal;

/** A pause of the given milliseconds, waited out before the next call. */
export type Sleep = (ms: number) => Promise<void>;

/** What the HTTP calls of one provider share: the token, the fetch, the endpoint, the deadline, the pause between retries and the log. */
export type Wire = {
  token: Secret; guardedFetch: typeof fetch; apiBase: string;
  deadline: Deadline; sleep: Sleep; note: LinePrinter;
};

/** The part of a provider's wire a single HTTP request needs: the token, the fetch, the endpoint and the deadline. */
export type PostWire = Pick<Wire, "token" | "guardedFetch" | "apiBase" | "deadline">;

/** The options of a Telegram send provider: the bot's token, its chats, and the seams a test replaces. */
export type TelegramProviderOptions = {
  token: Secret; chatId: number | string; announcementsChatId?: number | string; fetch?: typeof fetch; sleep?: Sleep;
  log?: LinePrinter; apiBase?: string; deadline?: Deadline; redactingFetch: RedactingFetch;
};

/** The chats a provider sends to: the chairman's chat, and the announcements channel when there is one. */
export type ChatIds = { chatId: number | string; announcementsChatId?: number | string; };

/** The chat each audience is sent to, by the audience's name. */
export type ChatFor = Record<string, number | string>;

/** How many destinations a provider has, and the chat each audience goes to. */
export type Destinations = { chatFor: ChatFor; destinations: number; };

/** What a provider is built from: the wire, the chairman's chat, the chat of each audience, and how many destinations there are. */
export type ProviderParts = { wire: Wire; chatId: number | string; chatFor: ChatFor; destinations: number; };

/** An edit of a sent message: its reference, the new text, and the audience it is in. */
export type EditRequest = { messageRef: string; text: string; audience?: string; };

/** A pin of a sent message: its reference and the audience it is in. */
export type PinRequest = { messageRef: string; audience?: string; };

/** Where a message is routed: its audience, its buttons, and the message it replies to. */
export type MessageRouting = { audience?: string; actions?: unknown[]; replyTo?: string; };

/** A message to send: its text, whether it is silent, and where it is routed. */
export type SendRequest = { text: string; silent?: boolean; } & MessageRouting;

/** The input of a send: the wire, the chat of each audience, whether there is a channel, and the message. */
export type SendInput = { wire: Wire; chatFor: ChatFor; hasChannel: boolean; message: SendRequest; };

/** What a send came to: the message reference of its first part, and the parts' references and audience. */
export type SendOutcome = { messageRef: string; silent: boolean; messageRefs: string[]; audience: string; };

/** An edit's outcome: the message reference, and whether the text was already that. */
export type EditOutcome = { messageRef: string; unchanged: boolean; };

/** A pin's outcome: the message reference that was pinned. */
export type PinOutcome = { messageRef: string; };

/** One button of an inline keyboard, as Telegram takes it: its label and its callback data. */
export type KeyboardButton = { text: string; callback_data: string; };

/** The parts of one send: the wire, the text parts, the chat, the silence, the reply target and the keyboard. */
export type PartsSend = { wire: Wire; parts: string[]; chat: number | string; silent: boolean; replyTo?: string; keyboard: KeyboardButton[][] | undefined; };

/** Whether a retry was spent before a failure. */
export type RetryFlag = { retried: boolean; };

/** A failed attempt: the error it failed with. */
export type FailedAttempt = { ok: false; error: TelegramSendError; };

/** What one attempt came to: Telegram's `result`, or the failure. */
export type Attempted = FailedAttempt | { ok: true; result: unknown; };

/** The options of a TelegramSendError: the HTTP status and the retry wait Telegram asked for, when it gave them. */
export type TelegramSendErrorOptions = { status?: number; retryAfter?: number; };

/** The fetch answer of one request, as Telegram's Bot API gave it. */
export type FetchResponse = Awaited<ReturnType<typeof fetch>>;

/** A request that got an answer, or the failure of one that got none. */
export type Responded = { response: FetchResponse };

/** The part of a message's text that is cut: the part to send, and what is left. */
export type Taken = { part: string; rest: string; };

/** The fields a message's payload is built from, for one part of it. */
export type PayloadParts = { chatId: number | string; text: string; silent: boolean; replyTo?: string; keyboard?: KeyboardButton[][]; };

/** How far a split message got when a part failed: the part that failed, counted from 0, and how many parts there are. */
export type PartProgress = { index: number; total: number; };

/** Whether a channel is set up for announcements. */
export type ChannelFlag = { hasChannel: boolean; };

/** The input of one HTTP request: the wire it goes through, the Bot API method, and what is posted. */
export type PostInput = { wire: PostWire; method: string; payload: Record<string, unknown>; };

/** The address and token of a Telegram chat: the chat and the optional announcements channel, with the bot's token. */
export type ChatSettingsWithToken = ChatIds & { token: Secret };

/** What a rejected Telegram call throws, as the tests read it. */
export type ThrownError = Error & { status?: number };
