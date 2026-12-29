import type { Secret } from "../../src/messaging/providers/secret.types.ts";
import type { RedactingFetch } from "../../src/plugins/manifest.types.ts";
import type { LinePrinter } from "./index.types.ts";
import type { PostedBody } from "./wire.types.ts";

/** The Telegram user and private chat that proved a pairing code. */
export type ChairmanIds = { userId: number; chatId: number; };

/** The outcome of a pairing that paired: the ids it wrote. */
export type PairedResult = { paired: true; userId: number; chatId: number; };

/** The outcome of a pairing that did not pair: the reason nothing was written. */
export type UnpairedResult = { paired: false; reason: string; };

/** The outcome of a pairing: the ids it wrote, or the reason nothing was written. */
export type PairingResult = PairedResult | UnpairedResult;

/** The options a pairing runs with: the bot's token, the file the ids are written to, and the seams a test replaces. */
export type PairingOptions = {
  token: Secret; chairmanFile: string; fetch?: typeof fetch; now?: () => number;
  sleep?: (ms: number) => Promise<void>; print?: LinePrinter; code?: string; ttlMs?: number; apiBase?: string; signal?: AbortSignal; redactingFetch: RedactingFetch;
};

/** What a pairing's polls work with. */
export type Attempting = {
  session: PairingSession; getUpdates: UpdatesPoll; chairmanFile: string;
  now: () => number; sleep: (ms: number) => Promise<void>; print: LinePrinter; signal?: AbortSignal;
};

/** What a poll found: who proved the code, if anyone did, and the offset that confirms everything seen so far. */
export type Polled = { paired: ChairmanIds | null; offset: number | undefined; };

/** The options of one pairing attempt: its code, the clock and how long the code lives. */
export type SessionOptions = { code: string; now: () => number; ttlMs?: number; };

/** What judging one update came to: ignored, refused with a reason, or paired with the ids of the sender. */
export type SessionVerdict = { outcome: "ignored"; } | { outcome: "refused"; reason: string; } | { outcome: "paired"; userId: number; chatId: number; };

/** One pairing attempt: its code, when the code dies, whether it has expired, and how an update is judged. */
export type PairingSession = { code: string; expiresAt: number; expired(): boolean; attempt(update: unknown): SessionVerdict; };

/** The state a single update is judged with: the update, the code, its expiry, the clock, and whether the code is spent. */
export interface AttemptRun {
  update: unknown;
  code: string;
  expiresAt: number;
  now: () => number;
  isSpent: () => boolean;
  markSpent: () => void;
}

/** The parts of a Telegram message pairing reads: the sender, the chat and its type, and the text. */
export type MessageParts = { userId: number; chatId: number; chatType: string; text: string; };

/** The input of one `getUpdates` call: the guarded fetch, the token, the API address, the cancelling signal, the offset and the time limit. */
export type GetUpdatesInput = { guarded: ReturnType<RedactingFetch>; token: Secret; apiBase: string; signal?: AbortSignal; offset: number | undefined; timeoutSeconds: number; };

/** The Telegram access the polls use: the token, the fetch, the API address and the cancelling signal. */
export type UpdatesFromOptions = { token: Secret; fetch: typeof fetch; apiBase: string; signal?: AbortSignal; redactingFetch: RedactingFetch; };

/** One `getUpdates` call: from an offset, for up to a number of seconds, giving the updates it got. */
export type UpdatesPoll = (offset: number | undefined, timeoutSeconds: number) => Promise<unknown[]>;

/** An open temporary file and the name it has until it is renamed into place. */
export type TemporaryFile = Readonly<{ descriptor: number; temporary: string }>;

/** The source of the time: a function that returns the current time in epoch milliseconds. */
export type ClockSource = { now: () => number; };

/** The options of one test message: the sender and chat ids, the chat type, the text, and the update id. */
export type MessageOptions = { id?: number; chat?: number; type?: string; text: string; updateId: number; };

/** A hook a test's fake clock runs on each `getUpdates` call: the call's number and the clock it may move. */
export type OnCallHook = (call: number, clock: TestClock) => void;

/** A test clock that moves only when told to. */
export type TestClock = { advance(ms: number): void; };

/** The options of a pairing test harness: the answers to successive `getUpdates` calls, the time limit, and a hook per call. */
export type HarnessOptions = { batches?: (unknown[] | Error)[]; ttlMs?: number; onCall?: OnCallHook; };

/** The chairman file as pairing writes it: the ids, and when they were paired. */
export type ChairmanFile = { userId: number; chatId: number; pairedAt: string; };

/** What one run of the pairing command did: its exit code, what it asked of Telegram, and what it printed. */
export type MainRun = { code: number; requested: string[]; out: string[]; err: string[] };

/** Runs the pairing command with the given arguments and says what it did. */
export type MainRunner = (argv: string[]) => Promise<MainRun>;

/** One `getUpdates` request a test's fake was sent: its URL and what was posted. */
export type RecordedPoll = PostedBody & { url: string };
