import type { LedgerHandle } from "../ledger/ledger.types.ts";
import type { NoticeMessage } from "./index.types.ts";

/** The ledger the notices are read from and written to. */
export type NoticeLedger = { read: LedgerHandle["read"]; append: (entry: Record<string, unknown>) => unknown; };

/** A refused message the chairman was not told about, and the tries made since: what `retryUndeliveredNotices` sends again. */
export type Unsent = { updateId: unknown; messageRef: string; tries: number; };

/** The port that sends the chairman a notice: it returns the ref the chat gave the message. */
export type NoticeSend = (message: NoticeMessage) => Promise<{ messageRef: string; }>;

/** The ports the retry passes run with: the ledger, the sender, the clock and the journal. */
export type RetryPorts = { ledger: NoticeLedger; send: NoticeSend; now: () => number; log: (line: string) => void; };

/** The ports the retries run with, and the signal and interval that drive them. */
export type NoticeRetryOptions = RetryPorts & { signal: AbortSignal; every?: number; };

/** Stops the retries, and waits for a pass that is already under way. */
export type StopRetries = () => Promise<void>;

/** The two handles the retry passes are driven by: one tick, and the wait for a pass in flight. */
export type RetryPasses = { tick: () => void; idle: () => Promise<void>; };

/** The ports one notice is retried with: its ledger, its sender and the journal. */
export type NoticePorts = { ledger: NoticeLedger; send: NoticeSend; log: (line: string) => void; };

/** What one send of a notice came back with: the ref the chat gave it, or the error it failed with. */
export type NoticeSendOutcome = { ref: string | null; error: unknown; };
