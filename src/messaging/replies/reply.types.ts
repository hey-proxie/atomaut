import type { LedgerHandle } from "../ledger/ledger.types.ts";
import type { parsePlaceholders } from "../placeholders.ts";
import type { Readers } from "../placeholders.types.ts";

/** What the readers returned for a `#N` the writer typed: the kind that reads it, its number as written, and its state. */
export type RowReading = { kind: "issue" | "pr"; number: string; state: string } | { error: string };

/** A row reading that has a kind, so it is an issue or a pull request and not a failed read. */
export type KindedRowReading = Extract<RowReading, { kind: string; }>;

/** The kind and number of a row, as a placeholder names it. */
export type RowIdentity = { kind: string; number: string; };

/** One rule the free text is checked against: what it matches, and the reason it is refused. */
export type FreeTextRule = { pattern: RegExp; reason: (match: string, rows: Map<string, RowReading>) => string; };

/** A problem with a reply: `placeholder` is the one as written, and null for a problem in the free text. */
export type Problem = { placeholder: string | null; reason: string };

/** The field that carries a corrected text, present only when there is one. */
export type CorrectionField = { corrected?: string; };

/** The result of checking a reply: refused with its problems, or checked and ready to send. */
export type Prepared = { outcome: "refused"; problems: Problem[]; sendable?: string; corrected?: string }
  | { outcome: "checked"; text: string; values: Record<string, string>; at: number };

/** The options a reply may be sent with: the message it answers. */
export type ReplyOptions = { replyTo?: string; };

/** A reply as the provider's `send` is handed it: its text, and the message it answers. */
export type ReplyMessage = { text: string; replyTo?: string; };

/** What the provider's `send` reports for a message that went: its ref, and whether an interrupt cut it short. */
export type DeliveredMessage = { messageRef: string; interrupted: boolean; };

/** What delivering a reply gives back: the message that went, or why it did not. */
export type DeliveryResult = DeliveredMessage | { error: string; };

/** The options a reply is checked with: the readers, the clock, and the limits. */
export type PrepareOptions = { readers: Readers; now: () => number; maxText?: number; spoken?: boolean; };

/** The parts of a checked reply: its placeholders, the values read, and the time of the read. */
export type CheckedReplyInput = { stated: ReturnType<typeof parsePlaceholders>; opined: ReturnType<typeof parsePlaceholders>; values: Map<string, string>; at: number; spoken: boolean; maxText: number; };

/** The limits a finished text is held to before it can be sent. */
export type UnsendableCheck = { maxText: number; spoken: boolean; };

/** A reply split at its `My read:` line: the facts before it, and the opinion from it on. */
export type OpinionSplit = { facts: string; opinion: string; };

/** What the free-text check reads: what the readers returned for each `#N`, and the rules the text must pass. */
export type FreeTextChecks = { rows: Map<string, RowReading>; rules: FreeTextRule[]; };

/** What a reply is sent with: the provider's way out, the ledger, the readers, and the options. */
export type ReplyInput = {
  send: (message: { text: string; replyTo?: string; }) => Promise<{ messageRef: string; interrupted?: boolean; }>;
  ledger: Pick<LedgerHandle, "append">;
  readers: Readers; now?: () => number; maxText?: number; spoken?: boolean;
};

/** What happened when a reply was sent: sent with its ref, refused with its problems, or failed in delivery. */
export type SendOutcome = { outcome: "sent"; messageRef: string; text: string; values: Record<string, string>; } |
  { outcome: "refused"; problems: Problem[]; sendable?: string; corrected?: string; } | { outcome: "failed"; error: string; };

/** The parts a send runs with, the options checked and the ledger written. */
export type ReplyPlan = { send: ReplyInput["send"]; ledger: ReplyInput["ledger"]; readers: Readers; now: () => number; maxText: number; spoken: boolean; };
