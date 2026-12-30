import type { createMessenger } from "../core.ts";
import type { LedgerLine } from "../ledger/ledger.types.ts";
import type { MessagingProvider } from "../providers/provider-contract.types.ts";
import type { AsksState, AudienceOf } from "./ask-fold.types.ts";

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

/** A kind's declaration in the messenger's configuration: the audience its asks address. */
export type KindDeclaration = { audience?: string };

/** The options of a test world: what the fake provider can do, and the messenger's configuration. */
export type WorldOptions = { capabilities?: Record<string, unknown>; config?: Parameters<typeof createMessenger>[0]["config"]; };

/** A message the fake provider is asked to edit: its ref and the text it is edited to. */
export type EditCall = { messageRef: string; text: string; audience?: string };
