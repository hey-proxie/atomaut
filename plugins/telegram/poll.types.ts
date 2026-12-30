import type { Secret } from "../../src/messaging/providers/secret.types.ts";
import type { RedactingFetch } from "../../src/plugins/manifest/messaging.types.ts";
import type { LinePrinter } from "./index.types.ts";
import type { createTelegramPollingProvider } from "./poll.ts";
import type { Caller } from "./poll/bot-caller.types.ts";
import type { fakeTelegram } from "./poll-fixture.ts";
import type { FixtureUpdate,Reply } from "./poll-fixture.types.ts";
import type { createTelegramProvider } from "./send.ts";

/** The options of a Telegram polling provider: the bot's token, the chats, and the seams a test replaces. */
export type PollingProviderOptions = {
  token: Secret; chatId: number | string; announcementsChatId?: number | string; fetch?: typeof fetch; sleep?: (ms: number) => Promise<void>;
  log?: LinePrinter; apiBase?: string; listenSeconds?: number; redactingFetch: RedactingFetch;
};

/** A message to delete: its chat, and the message id, which is null when the update named none. */
export type DeleteTarget = { chatId: number; messageId: number | null; };

/** The options of a test's main run: the answers to the first polls, the stop call, the updates held, and whether the chairman is paired and the key declared. */
export type MainHarnessOptions = { script?: Reply[]; stopAfter?: number; updates?: FixtureUpdate[]; paired?: boolean; withKey?: boolean; };

/** The fake Telegram a test's listener polls: what `fakeTelegram` returns. */
export type FakeTelegramHandle = ReturnType<typeof fakeTelegram>;

/** A listener's state directory and the fake Telegram it polls. */
export type ListenerSetup = { directory: string; telegram: FakeTelegramHandle; };

/** The options of one run of a test listener: the signal that ends it. */
export type RunOptions = { signal?: AbortSignal; };

/** The options of a button press in a test: the sender and the query id. */
export type PressOptions = { from?: number; queryId?: string; };

/** The fake fetch's init when only the signal is read: the signal that aborts the call. */
export type SignalInit = { signal: AbortSignal; };

/** Which files a test harness writes: the home and project roots, whether the chairman is paired, and whether the key is declared. */
export type HarnessFiles = { home: string; root: string; paired: boolean; withKey: boolean; };

/** A main run's directories and fake Telegram: the project root, the home, and the fake it polls. */
export type MainRunnerSetup = { root: string; home: string; telegram: FakeTelegramHandle; };

/** The environment a test's main run is given, which may be left out. */
export type RunEnvironment = { env?: Record<string, string | undefined>; };

/** A polling provider, as the listener and its handlers are given one. */
export type PollingProvider = ReturnType<typeof createTelegramPollingProvider>;

/** What the polling provider is made of: the sender, the Bot API caller and how long a poll is held open. */
export type PollingParts = { sender: ReturnType<typeof createTelegramProvider>; call: Caller; listenSeconds: number; };
