/** module: the board-load source of the board's signals (HEY-274): what of the board's own load is past its limit, each listed since it was first found */
import { loadSignals, setSignals } from "../board-signals/store.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import { overLimits } from "./signals.ts";

/**
 * Write the `board-load` signals of `context`'s board. Nothing is written while nothing is, and was not, listed, nor by a board that does not measure itself.
 *
 * @param context the board
 */
export function syncBoardLoad(context: Pick<PoolContext, "deps" | "settings" | "now">): void {
  const load = context.deps.boardLoad?.();
  if (load === undefined) return;
  const { stateDir } = context.settings;
  const now = context.now();
  const listed = new Map(loadSignals(stateDir).filter(({ kind }) => kind === "board-load").map(({ target, since }) => [target, since]));
  const signals = overLimits(load, now).map((found) => ({ ...found, since: listed.get(found.target) ?? now }));
  if (signals.length > 0 || listed.size > 0) setSignals(stateDir, "board-load", signals);
}
