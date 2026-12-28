/** The options a ledger is opened with: its file and the clock that stamps its lines. */
export type LedgerOptions = { path: string; now: () => number; };

/** A ledger opened at a path: where it is, how to append to it and how to read it back. */
export type LedgerHandle = { path: string; append: (entry: Record<string, unknown>) => Record<string, any>; read: () => Record<string, any>[]; };

/** The fields of one outbound attempt, as `deliveryLine` takes them: any further field is kept as it is. */
export type DeliveryFields = {
  key: string; provider: string; status: string; providerMessageId?: string; error?: string;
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

/** The shape of a secret in a text, and what is written in its place, given the match and its groups. */
export type TokenShape = readonly [shape: RegExp, replacement: (whole: string, ...groups: string[]) => string];
