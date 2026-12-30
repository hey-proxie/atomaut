import type { Secret } from "../../src/messaging/providers/secret.types.ts";
import type { RedactingFetch } from "../../src/plugins/manifest/messaging.types.ts";
import type { FakeFetchInit, LinePrinter } from "./index.types.ts";
import type { ChatFor } from "./send/audience.types.ts";
import type { Deadline, Sleep, Wire } from "./send/bot-api.types.ts";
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

/** The options of a Telegram send provider: the bot's token, its chats, and the seams a test replaces. */
export type TelegramProviderOptions = {
  token: Secret; chatId: number | string; announcementsChatId?: number | string; fetch?: typeof fetch; sleep?: Sleep;
  log?: LinePrinter; apiBase?: string; deadline?: Deadline; redactingFetch: RedactingFetch;
};

/** The chats a provider sends to: the chairman's chat, and the announcements channel when there is one. */
export type ChatIds = { chatId: number | string; announcementsChatId?: number | string; };

/** How many destinations a provider has, and the chat each audience goes to. */
export type Destinations = { chatFor: ChatFor; destinations: number; };

/** What a provider is built from: the wire, the chairman's chat, the chat of each audience, and how many destinations there are. */
export type ProviderParts = { wire: Wire; chatId: number | string; chatFor: ChatFor; destinations: number; };

/** The address and token of a Telegram chat: the chat and the optional announcements channel, with the bot's token. */
export type ChatSettingsWithToken = ChatIds & { token: Secret };

/** What a rejected Telegram call throws, as the tests read it. */
export type ThrownError = Error & { status?: number };
