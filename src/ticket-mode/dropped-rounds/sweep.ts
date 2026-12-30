/**
 * The dropped-rounds source of the board's signals (HEY-305), dropped rounds and held decisions a merge passed (HEY-348): `needs_attention` lists each, and the filing pass files a ticket for it (`board-filing/detectors.ts`). One is listed until that ticket is filed, or a person dismisses it or merges
 * it into another filing.
 *
 * @module
 */
import { loadMarks } from "../board-filing/held/marks.ts";
import { detectorId, isFiled, loadLedger } from "../board-filing/ledger.ts";
import { loadSignals, setSignals } from "../board-signals/store.ts";
import type { BoardSignal } from "../board-signals/store.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { droppedRoundSignals } from "./detect.ts";
import { settledSignals } from "./settled.ts";

/**
 * Write the `round-not-done` signals of `context`'s board, without the settled ones (HEY-327). Nothing is written while nothing is, and was not, listed. The ledger and the marks are read again after the pull requests, since a person may have
 * dismissed one meanwhile. THROWS when the ledger or the marks cannot be read.
 */
export async function syncDroppedRounds(context: Pick<PoolContext, "store" | "settings" | "now" | "codeHost" | "feedbackIgnores">): Promise<void> {
  const { stateDir: stateDirectory } = context.settings;
  const now = context.now();
  const { runLog = {}, entries } = context.store.get();
  const unmarked = unmarkedOf(stateDirectory, droppedRoundSignals(runLog, now, entries), now);
  const settled = await settledSignals(context, runLog, unmarked);
  const open = unmarkedOf(stateDirectory, unmarked.filter((signal) => !settled.has(signal)), now);
  const listed = loadSignals(stateDirectory).filter(({ kind }) => kind === "round-not-done");
  if (open.length > 0 || listed.length > 0) setSignals(stateDirectory, "dropped-rounds", open);
}

/** The `signals` that the board in `stateDirectory` has at `now` neither filed, dismissed nor merged into another filing. */
function unmarkedOf(stateDirectory: string, signals: readonly BoardSignal[], now: number): BoardSignal[] {
  const ledger = loadLedger(stateDirectory);
  const { dismissed, merged } = loadMarks(stateDirectory);
  return signals.filter((signal) => {
    const id = detectorId(signal.kind, signal.target ?? "");
    return !isFiled(ledger, id, now) && !Object.hasOwn(dismissed, id) && !Object.hasOwn(merged, id);
  });
}
