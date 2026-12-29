import type { createMessenger } from "../core.ts";
import type { LedgerLine } from "../ledger/ledger.types.ts";
import type { MessagingProvider } from "../providers/provider-contract.types.ts";

/** A message the asks module sent for one ask, with the first line it showed. */
export type Message = { ref: string; firstLine: string };

/** `rowLess` is the reason a kind with no row declared (a stall's, on a ledger from before that kind was retired), `null` for an ask that belongs to a row. */
export type Ask = {
  askId: string; key: string; row: string | null; rowLess: string | null; state: "open" | "resolved"; outcome: string | null;
  /** In the order sent: the first is the ask's own, the rest are changed briefs. Empty for an ask told only by a digest. */
  messages: Message[]; openedAt: number;
};

/** The asks folded from the ledger: the open and resolved asks, the episode count of each key, and the pinned list. */
export type AsksState = {
  /** The CURRENT episode of each key: a resolved one stays until the key asks again. */
  asks: Map<string, Ask>;
  /** How many episodes each key has opened, so a new one is numbered without reading the lines again. */
  episodes: Map<string, number>;
  list: { messageRef: string | null; pinnedRef: string | null; fingerprint: string | null };
};

/** What a key's kind says its audience is: what a line written before `audience` existed is classified by. */
export type AudienceOf = (key: string) => string | undefined;

/** The messaging provider's surface the asks module uses: its capabilities and its send, edit and pin calls. */
export type Provider = Pick<MessagingProvider, "capabilities" | "send" | "edit" | "pin">;

/** The outcome of one step on the pinned list: the key it wrote and the action it took. */
export type Decision = { key: string; action: string };

/** The state and ports the effects of `createAsks` close over, handed to the effects that need them. */
export type AsksEffects = {
  provider: Provider; state: AsksState; kept: boolean; maxText: number; append: (fields: Record<string, unknown>) => LedgerLine;
  now: () => number; noteDelivered: () => void;
};

/** The injected ports and folded history `createAsks` is built from. */
export type AsksDependencies = {
  provider: Provider; history: LedgerLine[]; now: () => number; append: (fields: Record<string, unknown>) => LedgerLine;
  noteDelivered: () => void; audienceOf: AudienceOf;
};

/** The fields of an ask's key: the key, its kind and the reason it names no row. */
export type AskFieldsOptions = { key: string; kind: string; rowLess: string | null; };

/** The key of an ask and the reason it names no row, if any. */
export type AskKeyOptions = { key: string; rowLess: string | null; };

/** A resolved ask: its key and how it was resolved. */
export type ResolvedCall = { key: string; outcome: string; };

/** The open asks of a list being rewritten, and the fingerprint of that set. */
export type ListRewrite = { open: Ask[]; fingerprint: string; };

/** The message ref of the pinned list, the text it is edited to, and its fingerprint. */
export type ListEdit = { messageRef: string; text: string; fingerprint: string; };

/** The text of a new pinned list, and its fingerprint. */
export type ListSend = { text: string; fingerprint: string; };

/** The messages of a resolved ask, how each reads once ticked, and the line to write on failure. */
export type TickEdits = { messages: Message[]; shown: (message: Message) => string; record: Record<string, unknown> };

/** The outcome, first line and length limit of a ticked ask message. */
export type TickedTextOptions = { outcome: string; firstLine: string; maxText: number; };

/** The open asks, the time the list is written and its length limit. */
export type RenderListOptions = { open: Ask[]; nowMs: number; maxText: number; };

/** How many asks follow a list line, and the length limit they must fit in. */
export type OverflowOptions = { after: number; maxText: number; };

/** A kind's declaration in the messenger's configuration: the audience its asks address. */
export type KindDeclaration = { audience?: string };

/** The options of a test world: what the fake provider can do, and the messenger's configuration. */
export type WorldOptions = { capabilities?: Record<string, unknown>; config?: Parameters<typeof createMessenger>[0]["config"]; };

/** A message the fake provider is asked to edit: its ref and the text it is edited to. */
export type EditCall = { messageRef: string; text: string; audience?: string };

/** What a line of the pinned list changes on it: all of it, or the one field the line says. */
export type ListChange = AsksState["list"] | Pick<AsksState["list"], "fingerprint"> | Pick<AsksState["list"], "pinnedRef"> | Record<string, never>;
