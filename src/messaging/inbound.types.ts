/** The ids of the one chairman an update is checked for: his user id and his private chat id. */
export type ChairmanIds = { userId: number; chatId: number };

/** The provider's declared identity, which an inbound event is checked against. */
export type ProviderIdentity = Readonly<{ from: string }>;

/** What `createInbound` is built from: the ledger, the chairman's ids and the provider's identity, if it declares one. */
export type InboundPorts = {
  ledger: { append: (entry: Record<string, unknown>) => Record<string, any>; read: () => Record<string, any>[] };
  chairman: ChairmanIds;
  identity?: ProviderIdentity;
};

/** The ledger an inbound listener appends its lines to and reads them from. */
export type InboundLedger = InboundPorts["ledger"];

/** A chat the bot was put in, as the ledger holds it. `title` is the chat's name, which is not a secret, and null when there is none. */
export type ChatSeen = { chatId: number; type: string; title: string | null };

/** What the ledger may say about an update. Never the text. */
export type Facts = {
  updateId: number | null; userId: number | null; chatId: number | null; chatType: string | null; kind: string | null;
  length: number | null; sha256: string | null;
  /** The provider's declared identity, on an `InboundEvent`'s line only. */
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the provider's declared sender is null when the update names none (inbound.ts:220), and the ledger lines that are not an InboundEvent's leave the key out (inbound.ts:208), a fact of its own
  from?: string | null;
};

/** The verdict of an update's classification and the reason for it; `hashed` says whether the hash of the text is kept. */
export type VerdictRecord = { verdict: string; reason: string | null; hashed?: boolean };

/** A ledger line for one verdict: the facts of the update with the verdict, and `hashed` always set. */
export type VerdictLine = Facts & { verdict: string; reason: string | null; hashed: boolean };

/** What the identity check of an event decides: whether it is accepted, with the value it mints or the reason it is dropped. */
export type Acceptance = { ok: true; accepted: Readonly<Record<string, any>>; facts: Facts } | { ok: false; reason: string; facts: Facts };

/** What the inbound listener did with one update. */
export type Handled =
  | { action: "replayed"; updateId: number }
  | { action: "ignore"; reason: string; chatId: number | null; chatType: string | null }
  | { action: "noted"; chatId: number; recorded: boolean }
  | { action: "forward"; accepted: Readonly<Record<string, any>> }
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
export type InboundBookSite = { ledger: InboundLedger; chairman: ChairmanIds; identity: ProviderIdentity | undefined; lines: Record<string, any>[] };

/** The kind of an event and its words: a message's text or a button's data. */
export type EventContent = { kind: "message" | "button"; words: string };

/** The chairman an event is checked against, and the identity the provider declares (null when it declares none). */
export type EventCheck = { declared: string | null; chairman: ChairmanIds };

/** The chairman an update is checked against, and the update itself. */
export type UpdateCheck = { chairman: ChairmanIds };

/** The parts of a located update that the identity check reads. */
export type IdentifiedUpdate = { updateId: number | null; chairman: ChairmanIds; facts: Facts; kind: string; payload: Record<string, any> };

/** The facts an update's sender, chat and content give the ledger. */
export type LocatedFactsSite = { kind: string; payload: Record<string, any>; sender: unknown; chat: unknown };

/** The parts of an accepted update that are copied into the accepted value. */
export type AcceptedUpdateSite = { kind: string; updateId: number | null; chairman: ChairmanIds; message: Record<string, any>; payload: Record<string, any> };

/** The parts of an update the identity drop reads, with the chairman they are checked against. */
export type IdentityDropSite = { sender: unknown; chat: unknown; message: unknown; payload: Record<string, any>; kind: string; chairman: ChairmanIds };

/** The parts of a message or press the content drop reads. */
export type ContentDropSite = { kind: string; message: Record<string, any>; payload: Record<string, any> };

/** The length and the hash of a text, as the ledger may hold them. */
export type ContentDescription = { length: number | null; sha256: string | null };

/** Where an update's payload is, or why it is dropped before anyone is asked who sent it. */
export type LocatedPayload = { drop: string } | { kind: "message" | "button"; payload: Record<string, any> };

/** A chat a notice names, by its id. */
export type ChairmanChat = { chatId: number };

/** The reading of a button's data: an option's id, or a word from the chairman's closed set. */
export type ButtonData = { kind: "option"; id: string } | { kind: "action"; name: string } | null;

/** The chairman the checks are made for, as the caller is configured with him. */
export type ChairmanSite = { chairman: ChairmanIds };
