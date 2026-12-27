/** The options a ledger is opened with: its file and the clock that stamps its lines. */
export type LedgerOptions = { path: string; now: () => number; };

/** A ledger opened at a path: where it is, how to append to it and how to read it back. */
export type LedgerHandle = { path: string; append: (entry: Record<string, unknown>) => Record<string, any>; read: () => Record<string, any>[]; };

/** The fields of one outbound attempt, as `deliveryLine` takes them: any further field is kept as it is. */
export type DeliveryFields = {
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- ledger lines hold providerMessageId and error as null when the send or the ack gave none (converse.ts recordForward, core.ts) and leave them out on the lines written without either, and the ledger files on disk hold both
  key: string; provider: string; status: string; providerMessageId?: string | null; error?: string | null;
  [extra: string]: unknown;
};

/**
 * What the core remembers about one key.
 * `open`: the chairman has been told (or the digest holding it is pending) and has not been told it cleared.
 * `pending`: held for its audience's digest, with the text to send or name it by.
 */
export type KeyRecord = {
  open: boolean; lastNotifiedAt: number; reminders: number; stateHash: string; messageRef: string | null;
  clearedAt: number | null; pending: { kind: string; text: string; audience?: string } | null;
  /** The sends that failed since the last delivered one, when the first of them (or of its deferrals) was, and whether the message was given up. */
  failedTries: number; firstUnsentAt: number | null; lastError: string | null; givenUp: boolean;
};
