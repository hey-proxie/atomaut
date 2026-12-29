import type { DigestPart } from "../answers/digest-text.types.ts";

/** The options a ledger is opened with: its file and the clock that stamps its lines. */
export type LedgerOptions = { path: string; now: () => number; };

/**
 * The fields a ledger line of some kind holds. `ts` is on every line, since `append` stamps it; which other fields a line has depends on who wrote it, and an old line may lack
 * the ones that came later. A line is told apart by `direction` (`in`, `reply`, `answer`, `queue`, `walk`, `watch`, `chat-seen`, `out`, and none for a delivery),
 * and a delivery line by `status` and `kind`.
 */
type LineFields = {
  direction: string; kind: string; status: string; error: string;
  key: string; provider: string; providerMessageId: string; stateHash: string; reminder: number; text: string; audience: string;
  silent: boolean; interrupted: boolean; reason: string; covers: string[]; parts: DigestPart[]; tries: number; misuse: string; held: string;
  askId: string; row: string; rowLess: string; outcome: string; edited: boolean; editedRefs: string[]; fingerprint: string;
  updateId: number; userId: number; chatId: number; chatType: string; to: string; length: number; sha256: string;
  verdict: string; from: string; type: string; title: string;
  origin: string; messageRef: string; delivery: string; handoff: string; taker: string; refusals: string[];
  ackRef: string; ackAt: string; attempt: number; intent: string; seat: string;
  replyTo: string; asOf: string; values: Record<string, string>; spoken: boolean;
  /** A step's name on a row, or a walk's step number. */
  step: string | number; request: string; via: string; failedStep: string; option: string; until: string; walkStep: number;
  walk: string; event: string; checked: string; verified: boolean;
  op: string; id: string; result: string; handFix: boolean; thing: string; state: string;
};

/** A line as it is read back: `ts`, and whichever of the fields its writer wrote with a value. */
export type LedgerLine = { ts: string } & Partial<LineFields>;

/** A line as its file holds it: what the writer wrote, its `null`s included. */
export type WrittenLine = Readonly<Record<string, unknown>>;

/** A parsed line, before its `null`s are left out. */
export type ParsedLine = LedgerLine & Record<string, unknown>;

/** A line about one key: every delivery line but the one for a malformed event, which has a null key. */
export type KeyedLine = LedgerLine & { key: string };

/** A ledger opened at a path: where it is, how to append to it and how to read it back. */
export type LedgerHandle = { path: string; append: (entry: Record<string, unknown>) => LedgerLine; read: () => LedgerLine[]; };

/** The fields of one outbound attempt, as `deliveryLine` takes them: any further field is kept as it is. */
export type DeliveryFields = {
  key: string; provider: string; status: string; providerMessageId?: string; error?: string;
  [extra: string]: unknown;
};

/** What a delivered `cleared` notification changes on a key's record. */
export type Cleared = Pick<KeyRecord, "open" | "clearedAt">;

/** What a delivered reminder changes. */
export type Reminded = Pick<KeyRecord, "reminders" | "lastNotifiedAt">;

/** What a delivered message that opens an episode changes: `messageRef` is emptied, where the others leave it as it was. */
export type Opened = Pick<KeyRecord, "open" | "lastNotifiedAt" | "reminders" | "stateHash" | "messageRef">;

/** What a notification changes by its kind. */
export type KindChange = Cleared | Reminded | Opened;

/** What a notification changes: by its kind, and the message it went as when it was sent. */
export type NotificationChange = KindChange | (KindChange & Pick<KeyRecord, "messageRef">);

/**
 * What the core remembers about one key.
 * `open`: the chairman has been told (or the digest holding it is pending) and has not been told it cleared.
 * `pending`: held for its audience's digest, with the text to send or name it by.
 */
export type KeyRecord = {
  open: boolean; lastNotifiedAt: number; reminders: number; stateHash: string; messageRef: string | null;
  clearedAt: number | null; pending: { kind?: string; text: string; audience?: string } | null;
  /** The sends that failed since the last delivered one, when the first of them (or of its deferrals) was, and whether the message was given up. */
  failedTries: number; firstUnsentAt: number | null; lastError: string | null; givenUp: boolean;
};

/** The shape of a secret in a text, and what is written in its place, given the match and its groups. */
export type TokenShape = readonly [shape: RegExp, replacement: (whole: string, ...groups: string[]) => string];
