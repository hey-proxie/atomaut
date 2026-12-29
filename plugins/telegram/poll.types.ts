import type { Accepted, Handled } from "../../src/messaging/inbound.types.ts";
import type { ListenOptions } from "../../src/messaging/providers/provider-contract.ts";
import type { Secret } from "../../src/messaging/providers/secret.types.ts";
import type { RedactingFetch } from "../../src/plugins/manifest.types.ts";
import type { LinePrinter } from "./index.types.ts";
import type { ChairmanIds } from "./pair.types.ts";
import type { PollingProvider } from "./poll.ts";
import type { fakeTelegram } from "./poll-fixture.ts";
import type { FixtureUpdate,Reply } from "./poll-fixture.types.ts";

/** The options of a Telegram polling provider: the bot's token, the chats, and the seams a test replaces. */
export type PollingProviderOptions = {
  token: Secret; chatId: number | string; announcementsChatId?: number | string; fetch?: typeof fetch; sleep?: (ms: number) => Promise<void>;
  log?: LinePrinter; apiBase?: string; listenSeconds?: number; redactingFetch: RedactingFetch;
};

/** A message to delete: its chat, and the message id, which is null when the update named none. */
export type DeleteTarget = { chatId: number; messageId: number | null; };

/** What one poll answers: the updates it got and the offset that confirms them. */
export type Batch = { updates: unknown[]; cursor: number | undefined; };

/** What a long poll is asked from: the offset, and the signal that ends it. */
export type PollRequest = { cursor: number | undefined; signal?: AbortSignal };

/** The options of a Bot API method call: the signal that cancels it and its time limit in milliseconds. */
export type CallOptions = { signal?: AbortSignal; timeoutMs?: number; };

/** One Telegram Bot API method, as a function: the method's name, its payload and its call options. */
export type Caller = (method: string, payload: Record<string, unknown>, options?: CallOptions) => Promise<unknown>;

/** The Telegram access a caller is built with: the token, the fetch, the API address and the redacting fetch. */
export type CallerOptions = { token: Secret; fetch: typeof fetch; apiBase: string; redactingFetch: RedactingFetch; };

/** What one method call is made with: the guarded fetch, the token, the API address, the method, its payload and its options. */
export type CallMethodInput = { guarded: typeof fetch; token: Secret; apiBase: string; method: string; payload: Record<string, unknown>; options?: CallOptions; };

/** An update as far as its id goes: the id, when there is one. */
export type UpdateIdCarrier = { update_id?: unknown };

/** The options of the listener's loop: the listener's own options and the provider it polls, with the clock it measures by. */
export type RunListenerOptions = ListenOptions & { provider: PollingProvider; now?: () => number; };

/** The chairman's ids, as the listener's handlers read them. */
export type Chairman = ChairmanIds;

/** A clock: a function that returns the current time in epoch milliseconds. */
export type Clock = () => number;

/** The handlers each update of a batch goes through: the core's inbound handler, the button answerer and the performer. */
export type HandlerParts = {
  inbound: { handle: (update: unknown) => Handled; }; answer: (update: unknown) => Promise<void>;
  perform: (action: Handled) => Promise<void>;
};

/** A forwarding hook: called with each message the core accepted for the chairman. */
export type ForwardHook = (accepted: Accepted) => Promise<void> | void;

/** The options of the parts a listener's loop works with: the provider, the inbound handler, the chairman, the hook and the log. */
export type PartsOptions = {
  provider: PollingProvider; inbound: Polling["parts"]["inbound"]; chairman: Chairman; onForward: ForwardHook; log: LinePrinter;
};

/** The state of the listener's loop: the polling state, the offset it asks from, the log, the wait and the hearing. */
export type LoopState = { polling: Polling; cursor: Cursor; log: LinePrinter; sleep: ListenOptions["sleep"]; hearing: Hearing; };

/** A poll that got no answer, apart from a failure to handle the batch of one that did. */
export type LostPoll = Error & { isLostPoll: true };

/** The offset a poll asks from. */
export type Cursor = ReturnType<ListenOptions["offsets"]["read"]>;

/** What the loop is told of each poll: a good one, or a failed one with its reason. */
export type Hearing = { good: () => void; failed: (reason: string) => void };

/** When the last good poll was, and whether it has been said that there is none. */
export type Heard = Readonly<{ goodAt: number; isSaid: boolean }>;

/** A thunk that says something once: it takes no arguments and returns nothing. */
export type SayIt = () => void;

/** What each turn of the listener's loop works with: the provider, the offset file, the handlers and the signal. */
export type Polling = { provider: PollingProvider; offsets: ListenOptions["offsets"]; parts: HandlerParts; signal: ListenOptions["signal"] };

/** The options of a back-off after a failed turn: the log, the wait seam and the hearing. */
export type BackOffOptions = { log: LinePrinter; sleep: ListenOptions["sleep"]; hearing: Hearing };

/** Does one step of a performed action: its result is not used, and a step that fails is logged. */
export type Step = () => Promise<unknown> | unknown;

/** The options of the performer: the provider, the chairman, the forwarding hook and the log. */
export type PerformerOptions = {
  provider: PollingProvider; chairman: Chairman; onForward: ForwardHook; log: LinePrinter;
};

/** Performs what the core said to do with one update. */
export type Performer = (action: Handled) => Promise<void>;

/** The options of a reply: the provider, the log and the action that asks for it. */
export type ReplyOptions = { provider: PollingProvider; log: LinePrinter; action: Extract<Handled, { action: "reply" }>; };

/** The options of the answerer: the provider, the chairman and the log. */
export type AnswererOptions = { provider: PollingProvider; chairman: Chairman; log: LinePrinter; };

/** Answers the button press of one update, if it carries one. */
export type Answerer = (update: unknown) => Promise<void>;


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
