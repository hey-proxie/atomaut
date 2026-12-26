import type { InboundEvent, Intent, ListenOptions, MessagingCapabilities } from "./provider-contract.types.ts";

/** A record as a fake keeps it: any fields, as a test or the wire writes them. */
export type Fields = Record<string, any>;

/** The capabilities a fake declares: the contract's, with the size of a text and the number of destinations. */
export type DeclaredCapabilities = MessagingCapabilities & { maxText: number; destinations: number };

/** The capabilities a channel rule reads: the contract's, with the number of destinations. */
export type ChannelDeclared = MessagingCapabilities & { destinations: number };

/** The capabilities a size limit reads: the contract's, with the most characters a text may hold. */
export type LimitDeclared = MessagingCapabilities & { maxText: number };

/** A message as a caller hands it to `send`: its text, and the options it carries. */
export type OutgoingMessage = { text: string; silent?: boolean; actions?: unknown[]; replyTo?: string; audience?: string };

/** A change to a sent message: which message, and the text it is edited to. */
export type EditChange = { messageRef: string; text: string; audience?: string };

/** The message a pin names. */
export type PinTarget = { messageRef: string; audience?: string };

/** One edit the fake recorded: the message, and the text it read before and after. */
export type EditRecord = { messageRef: string; from: string; to: string };

/** What the fake keeps of what was done to it, in the order it was done. */
export type FakeBooks = {
  intents: Intent[]; events: InboundEvent[]; sent: Fields[]; inbox: Fields[]; failures: unknown[];
  edits: EditRecord[]; pinned: string[]; deleted: Fields[];
};

/** The parts a fake's sends are wired from: its declared capabilities, its speech, the duration of a send and its books. */
export type FakeWiring = { declared: DeclaredCapabilities; speech: Speech; sendMs: number; books: FakeBooks };

/** The settings a fake is made with, all optional. */
export type FakeOptions = { id?: string; capabilities?: MessagingCapabilities; interruptible?: boolean; sendMs?: number; identity?: Readonly<{ from: string }> };

/** What a fake keeps unchanged about itself: its id, its capabilities, its identity and whether it can be interrupted. */
export type FakeProfile<D extends DeclaredCapabilities> = { id: string; declared: D; identity: FakeOptions["identity"]; interruptible: boolean; speech: Speech };

/** What a send is refused with: the failures queued for it and the capabilities it is checked against. */
export type RefusalContext = { failures: unknown[]; declared: DeclaredCapabilities };

/** The fake an interrupt adds to, when the fake can be interrupted. */
export type InterruptTarget = { interrupts: number };

/** A poll's cursor and the signal that ends it. */
export type PollRequest = { cursor: number | undefined; signal: AbortSignal | undefined };

/** A function that ends one send in flight. */
export type Cut = () => void;

/** The sends in flight of a fake: how long each is said for, and the cut that ends them all. */
export type Speech = { say: (characters: number) => Promise<boolean>; cutAll: () => void };

/** What the listener polls: the updates after a cursor, and the send it answers with. */
export type Pollable = {
  poll: (cursor: number | undefined, signal?: AbortSignal) => Promise<{ updates: Fields[]; cursor: number | undefined }>;
  send: (message: { text: string }) => Promise<unknown>;
};

/** The queued intents and events a listener works through, and the provider its updates come from. */
export type Inbox = { provider: Pollable; deleted: Fields[]; intents: Intent[]; events: InboundEvent[] };

/** Everything a listener runs with: the inbox, and the options the core gave it. */
export type Listener = Required<Pick<ListenOptions, "inbound" | "offsets" | "onForward" | "onIntent">> & Pick<ListenOptions, "signal"> & Inbox;

/** Where a listener is in the inbox: the cursor it has reached. */
export type Position = { cursor: number | undefined };

/** The fake itself, read back as the listener's provider once it is built. */
export type SelfProvider = () => Pollable;
