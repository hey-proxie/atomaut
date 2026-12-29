import type { LedgerHandle } from "./ledger/ledger.types.ts";
import type { MessagingProvider } from "./providers/provider-contract.types.ts";

/** The options a test brief is built with; each one is optional. */
export type RowOptions = { act?: boolean; options?: number };

/** What one watcher pass sent, where its ledger is, and how to read that ledger. */
export type WatchedRun = { sent: SentToChat; path: string; ledger: () => LedgerHandle };

/** The message the recording provider was handed. */
export type SentToChat = { text: string; actions?: { label: string; data: string }[] };

/** The recording provider: a provider that keeps what it was handed. */
export type RecordingProvider = MessagingProvider & { sent: SentToChat[] };
