/** The watch list: add, list and remove over the ledger. */
import { attemptAsync } from "../../../lib/attempt.ts";
import { describeError } from "../../ledger/ledger.ts";
import { checkMessage } from "../../ledger/record-program.ts";
import { stateFingerprint } from "../event.ts";
import { isTerminal, WATCHABLE, whyNotWatchable } from "./kinds.ts";
import type { WatchThing, WatchThingRef } from "./kinds.types.ts";
import { activeWatches,WATCH_DIRECTION } from "./ledger-fold.ts";
import type { Outcome, Ports, WatchListing } from "./list.types.ts";
import { readState } from "./read-state.ts";

/**
 * The watch list over the ledger. A watch is recorded in the ledger, so it survives the conversation being cleared or compacted: before this, a thing the chairman asked about
 * lived only in the conversation's context, and the follow-up never came. Removing a watch sends no message.
 * @param ports the ledger, the readers and the clock the list uses
 * @param ports.ledger the ledger the watch lines are kept in
 * @param ports.readers the placeholder readers
 * @param ports.now the clock, in epoch milliseconds
 */
export function createWatchList({ ledger, readers, now }: Ports) {
  return {
    add: ({ kind, id, ref }: WatchThingRef) => addWatch({ kind, id, ref }, { ledger, readers, now }),
    list: () => listWatches(ledger),
    remove: ({ kind, id }: WatchThing) => removeWatch({ kind, id }, ledger),
  };
}

async function addWatch({ kind, id, ref }: WatchThingRef, { ledger, readers, now }: Ports): Promise<Outcome> {
  const early = outcomeBeforeRead(ledger, { kind, id, ref });
  return early ?? watchFromNow({ kind, id, ref }, { ledger, readers, now });
}

function listWatches(ledger: Ports["ledger"]): WatchListing[] {
  return activeWatches(ledger.read()).map((watch) => ({ thing: watch.thing, label: WATCHABLE[watch.kind].label(watch.id), since: watch.addedAt, messageRef: watch.messageRef }));
}

function removeWatch({ kind, id }: WatchThing, ledger: Ports["ledger"]): Outcome {
  const bad = whyNotWatchable(kind, id);
  if (bad !== null) return { outcome: "refused", say: bad };
  const thing = `${kind}:${id}`;
  const label = WATCHABLE[kind].label(id);
  if (activeWatches(ledger.read()).every((watch) => watch.thing !== thing)) return { outcome: "refused", say: `${label} is not being watched` };
  ledger.append({ direction: WATCH_DIRECTION, op: "remove", thing });
  return { outcome: "done", say: `no longer watching ${label}. Nothing was sent.` };
}

function outcomeBeforeRead(ledger: Ports["ledger"], { kind, id, ref }: WatchThingRef): Outcome | null {
  const bad = whyNotWatchable(kind, id);
  if (bad !== null) return { outcome: "refused", say: bad };
  const checked = checkMessage(ledger.read(), { ref, text: null });
  if (!checked.ok) return { outcome: "refused", say: checked.why };
  if (activeWatches(ledger.read()).every((watch) => watch.thing !== `${kind}:${id}`)) return null;
  return { outcome: "already", say: `${WATCHABLE[kind].label(id)} is already being watched. Nothing was written.` };
}

/**
 * Writes the `add` line for a thing that can be read now and is not final. The line carries no `key`, so `foldLedger` never takes one for a notification. A thing removed
 * and added again while the core still holds its old `watch:<thing>` delivery is compared by the core against that older state, so a first change back to exactly the state
 * last told is not told; a thing that has ended is refused here, which is the common form of this.
 * @param start the thing to watch and the chairman's message that asked for it
 * @param start.kind the kind of thing: row, pr, run or unit
 * @param start.id the id of that thing
 * @param start.ref the chairman's message the ledger took in
 * @param ports the ledger, the readers and the clock
 * @param ports.ledger the ledger the add line is appended to
 * @param ports.readers the placeholder readers
 * @param ports.now the clock, in epoch milliseconds
 */
async function watchFromNow({ kind, id, ref }: WatchThingRef, { ledger, readers, now }: Ports): Promise<Outcome> {
  const label = WATCHABLE[kind].label(id);
  const read = await attemptAsync(() => readState({ kind, id }, { readers, now }));
  if (!read.ok) return { outcome: "refused", say: `${label} cannot be read, so it was not watched: ${describeError(read.error)}` };
  const state = read.value;
  if (isTerminal(kind, state)) return { outcome: "refused", say: `${label} is already ${state}: nothing will change, so it was not watched` };
  ledger.append({ direction: WATCH_DIRECTION, op: "add", thing: `${kind}:${id}`, messageRef: ref, state, stateHash: stateFingerprint({ state }) });
  return { outcome: "done", say: `watching ${label} (now ${state}); the chairman is told when its state changes, and it ends when it does.` };
}
