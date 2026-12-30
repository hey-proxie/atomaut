/** The options of one pairing attempt: its code, the clock and how long the code lives. */
export type SessionOptions = { code: string; now: () => number; ttlMs?: number; };

/** What judging one update came to: ignored, refused with a reason, or paired with the ids of the sender. */
export type SessionVerdict = { outcome: "ignored"; } | { outcome: "refused"; reason: string; } | { outcome: "paired"; userId: number; chatId: number; };

/** One pairing attempt: its code, when the code dies, whether it has expired, and how an update is judged. */
export type PairingSession = { code: string; expiresAt: number; expired(): boolean; attempt(update: unknown): SessionVerdict; };

/** The parts of a Telegram message pairing reads: the sender, the chat and its type, and the text. */
export type MessageParts = { userId: number; chatId: number; chatType: string; text: string; };

/** The state a single update is judged with: the update, the code, its expiry, the clock, and whether the code is spent. */
export interface AttemptRun {
  update: unknown;
  code: string;
  expiresAt: number;
  now: () => number;
  isSpent: () => boolean;
  markSpent: () => void;
}
