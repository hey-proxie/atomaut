/**
 * The dropped-rounds source of the board's signals (HEY-305): `needs_attention` lists each, and the filing pass files a ticket for it (`board-filing/detectors.ts`). One is listed until that ticket is filed, or a person dismisses it or merges
 * it into another filing.
 *
 * @module
 */
import { isFiled, loadLedger, detectorId } from "../board-filing/ledger.ts";
import { loadMarks } from "../board-filing/marks.ts";
import { loadSignals, setSignals } from "../board-signals/store.ts";
import type { PoolContext } from "../pool-context.ts";
import { droppedRoundSignals } from "./detect.ts";

/** Write the `round-not-done` signals of `ctx`'s board. Nothing is written while nothing is, and was not, listed. THROWS when the ledger or the marks cannot be read. */
export function syncDroppedRounds(ctx: Pick<PoolContext, "store" | "settings" | "now">): void {
  const { stateDir } = ctx.settings;
  const now = ctx.now();
  const ledger = loadLedger(stateDir);
  const { dismissed, merged } = loadMarks(stateDir);
  const open = droppedRoundSignals(ctx.store.get().runLog ?? {}, now).filter((signal) => {
    const id = detectorId(signal.kind, signal.target ?? "");
    return !isFiled(ledger, id, now) && !(id in dismissed) && !(id in merged);
  });
  const listed = loadSignals(stateDir).filter(({ kind }) => kind === "round-not-done");
  if (open.length > 0 || listed.length > 0) setSignals(stateDir, "dropped-rounds", open);
}
