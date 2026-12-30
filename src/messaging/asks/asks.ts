/** The asks the chairman has been sent: a resolved one is ticked in place, and the open ones are kept in one pinned list. */
import type { LedgerLine } from "../ledger/ledger.types.ts";
import { applyAskLine, foldAsks } from "./ask-fold.ts";
import type { AsksDependencies, AsksEffects } from "./asks.types.ts";
import { syncList } from "./pinned-list.ts";
import { didTickResolved } from "./ticked-message.ts";
import type { ResolvedCall } from "./ticked-message.types.ts";

/**
 * The effects, over an injected provider. `append` is the messenger's ledger writer (it applies the line to the messenger's own fold and to
 * `state` here, through `apply`), and `noteDelivered` tells the hourly cap about the one real message this module ever sends: the list.
 * The list is sent silently and past the rate limiter, because bookkeeping must not ring and a held-back list is a list that lies; a deleted list message is replaced by a fresh one.
 * This module never invents a message the ledger does not hold. A provider that cannot both edit and pin keeps none of this (`kept` is false): its asks are reminded and cleared by message, because an ask that is neither ticked nor listed is only visible through its reminders.
 * @param options the provider, the ledger's history and the injected effects
 * @param options.provider the messaging provider
 * @param options.history the ledger lines folded at start
 * @param options.now the clock, in epoch milliseconds
 * @param options.append writes a ledger line
 * @param options.noteDelivered tells the hourly cap about a sent message
 * @param options.audienceOf says which audience a key's kind addresses
 */
export function createAsks(options: AsksDependencies) {
  const effects = asksEffects(options);
  const { kept, state } = effects;
  return {
    kept,
    state,
    apply: (line: LedgerLine) => applyAskLine(state, line, options.audienceOf),
    tickResolved: (call: ResolvedCall) => didTickResolved(effects, call),
    syncList: () => syncList(effects),
  };
}

function asksEffects({ provider, history, now, append, noteDelivered, audienceOf }: AsksDependencies): AsksEffects {
  const state = foldAsks(history, audienceOf);
  const maxText = provider.capabilities.maxText;
  const isKept = provider.capabilities.edit === true && provider.capabilities.pin === true && provider.capabilities.spoken !== true;
  return { provider, state, kept: isKept, maxText, append, now, noteDelivered };
}
