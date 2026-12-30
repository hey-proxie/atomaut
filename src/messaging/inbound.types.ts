import type { LedgerHandle, LedgerLine } from "./ledger/ledger.types.ts";

/** An object of Telegram's (an update, a message, a chat) whose fields are not yet checked: each is checked where it is read. */
export type UpdatePart = Record<string, unknown>;

/** The ids of the one chairman an update is checked for: his user id and his private chat id. */
export type ChairmanIds = { userId: number; chatId: number };

/** The provider's declared identity, which an inbound event is checked against. */
export type ProviderIdentity = Readonly<{ from: string }>;

/** What `createInbound` is built from: the ledger, the chairman's ids and the provider's identity, if it declares one. */
export type InboundPorts = {
  ledger: Pick<LedgerHandle, "append" | "read">;
  chairman: ChairmanIds;
  identity?: ProviderIdentity;
};

/** The ledger an inbound listener appends its lines to and reads them from. */
export type InboundLedger = InboundPorts["ledger"];

/** A chat the bot was put in, as the ledger holds it. `title` is the chat's name, which is not a secret, and null when there is none. */
export type ChatSeen = { chatId: number; type: string; title: string | null };

/** Who an `InboundEvent`'s line says it is from: the identity the provider declares, or `null` when it declares none. */
export type EventSender = { from: string | null };

/** What the ledger may say about an update. Never the text. */
export type Facts = {
  updateId: number | null; userId: number | null; chatId: number | null; chatType: string | null; kind: string | null;
  length: number | null; sha256: string | null;
  /** Set for an `InboundEvent`, and left out for an update of a provider with a user and chat id. */
  event?: EventSender;
};

/** The verdict of an update's classification and the reason for it; `hashed` says whether the hash of the text is kept. */
export type VerdictRecord = { verdict: string; reason: string | null; hashed?: boolean };

/** A ledger line for one verdict: the facts of the update with the verdict, and `hashed` always set. */
export type VerdictLine = Facts & { verdict: string; reason: string | null; hashed: boolean };

/** What every accepted value says: which update it was, and the chairman it is from. `from` is the declared identity, for an event of a provider with no user and chat id. */
type AcceptedBase = { updateId: number | null; userId: number; chatId: number; messageId: number | null; replyToMessageId: number | null; from?: string };

/** A message the chairman wrote. */
export type AcceptedMessage = Readonly<AcceptedBase & { kind: "message"; text: string }>;

/** A button the chairman pressed. `callbackQueryId` is null for a provider that has none. */
export type AcceptedPress = Readonly<AcceptedBase & { kind: "button"; data: string; callbackQueryId: string | null }>;

/** What the chairman said, once the identity check has let it through. */
export type Accepted = AcceptedMessage | AcceptedPress;

/** What the identity check of an event decides: whether it is accepted, with the value it mints or the reason it is dropped. */
export type Acceptance = { ok: true; accepted: Accepted; facts: Facts } | { ok: false; reason: string; facts: Facts };

/** What the inbound listener did with one update. */
export type Handled =
  | { action: "replayed"; updateId: number }
  | { action: "ignore"; reason: string; chatId: number | null; chatType: string | null }
  | { action: "noted"; chatId: number; recorded: boolean }
  | { action: "forward"; accepted: Accepted }
  | { action: "reply"; reason: string; text: string; chatId: number; deleteMessage: { chatId: number; messageId: number | null } | null };

/** The state an inbound listener keeps: its ledger, the chairman, the declared identity and the update ids seen and heard. */
export type InboundBook = {
  ledger: InboundLedger;
  chairman: ChairmanIds;
  declared: string | null;
  seen: Set<unknown>;
  heard: Set<unknown>;
  knownChats: Set<unknown>;
};

/** What the inbound book is built from: the ledger, the chairman, the identity, and the ledger lines read so far. */
export type InboundBookSite = { ledger: InboundLedger; chairman: ChairmanIds; identity: ProviderIdentity | undefined; lines: LedgerLine[] };

/** The kind of an event and its words: a message's text or a button's data. */
export type EventContent = { kind: "message" | "button"; words: string };

/** The chairman an event is checked against, and the identity the provider declares (null when it declares none). */
export type EventCheck = { declared: string | null; chairman: ChairmanIds };

/** The chairman an update is checked against, and the update itself. */
export type UpdateCheck = { chairman: ChairmanIds };

/** The parts of a located update that the identity check reads. */
export type IdentifiedUpdate = { updateId: number | null; chairman: ChairmanIds; facts: Facts; kind: Accepted["kind"]; payload: UpdatePart };

/** The facts an update's sender, chat and content give the ledger. */
export type LocatedFactsSite = { kind: string; payload: UpdatePart; sender: unknown; chat: unknown };

/** The event an accepted value is made from, its chairman and the identity its provider declares. */
export type AcceptedEventSite = { updateId: number; chairman: ChairmanIds; declared: string };

/** The parts of an accepted update that are copied into the accepted value. */
export type AcceptedUpdateSite = { kind: Accepted["kind"]; updateId: number | null; chairman: ChairmanIds; message: UpdatePart; payload: UpdatePart };

/** The parts of an update the identity drop reads, with the chairman they are checked against. */
export type IdentityDropSite = { sender: unknown; chat: unknown; message: unknown; payload: UpdatePart; kind: string; chairman: ChairmanIds };

/** The parts of a message or press the content drop reads. */
export type ContentDropSite = { kind: string; message: UpdatePart; payload: UpdatePart };

/** The length and the hash of a text, as the ledger may hold them. */
export type ContentDescription = { length: number | null; sha256: string | null };

/** Where an update's payload is, or why it is dropped before anyone is asked who sent it. */
export type LocatedPayload = { drop: string } | { kind: "message" | "button"; payload: UpdatePart };

/** A chat a notice names, by its id. */
export type ChairmanChat = { chatId: number };

/** The reading of a button's data: an option's id, or a word from the chairman's closed set. */
export type ButtonData = { kind: "option"; id: string } | { kind: "action"; name: string } | { kind: "unknown" };

/** The chairman the checks are made for, as the caller is configured with him. */
export type ChairmanSite = { chairman: ChairmanIds };
