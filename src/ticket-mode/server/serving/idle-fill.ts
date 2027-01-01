// @ts-check
/**
 * The idle fill's sweep, with its signals and the tracker label it picks tickets by.
 */
import { availableParallelism, loadavg } from "node:os";

import { keptLanding } from "../../../lib/state-files/kept-writes.ts";
import { parkedKeys } from "../../board-filing/descent/chains.ts";
import { boardSignalsPath, setSignals } from "../../board-signals/store.ts";
import { fileLedger } from "../../idle-fill/ledger.ts";
import { idleFillSweep } from "../../idle-fill/sweep.ts";
import type { IdleFillDependencies } from "../../idle-fill/sweep.types.ts";
import { log } from "../../pool/pool-state.ts";
import { readChoice } from "../../read-routes.ts";
import type { SweepRun } from "../../server.types.ts";
import type { TicketSettings } from "../../settings/index.types.ts";
import { claimantOf } from "../../settings/instance-identity.ts";
import type { BoardDependencies } from "../board-types.types.ts";
import type { createBoard } from "../create-board.ts";
import type { ReadLoad } from "./idle-fill.types.ts";
import { isStartsHeld } from "./starts-held.ts";

/**
 * The idle fill's sweep (A11-559), over a board made by {@link createBoard}: free slots that have stayed free for more than 15 minutes with nothing queued able to start are filled from the tracker's ready tickets, by priority then age,
 * on the saved choice, within `tickets.idleFill.perDay` a UTC day. `serve` schedules it with the feedback sweeps (`startFeedbackSweeps`).
 * @param board the board's store, its one queue add and its pool
 * @param dependencies what the board was made with: the tracker, the settings, the clock, the saved choice's file and the pool's host reading
 */
export function idleFillOf(board: Pick<ReturnType<typeof createBoard>, "store" | "queueTickets" | "pool">, dependencies: BoardDependencies): SweepRun {
  const { settings, source } = dependencies;
  const host = hostLoadOf(dependencies);
  return idleFillSweep({
    source, parked: () => parkedKeys(settings.stateDir), store: board.store, queueTickets: board.queueTickets, settings: () => settings.idleFill, ticketLabel: () => trackerLabelOf(settings), clones: () => Object.keys(settings.clones),
    takenStates: settings.takenStates, claimant: () => claimantOf(settings), host, held: () => isStartsHeld(board.pool), now: dependencies.now ?? Date.now, ledger: fileLedger(settings.stateDir),
    runChoice: () => { const { model, effort } = readChoice(dependencies.choicePath); return { model, effort }; },
    signals: idleFillSignals(settings.stateDir), log,
  });
}

/** Writes the idle fill's signals into `stateDirectory`, and gives back the landing of that write. */
const idleFillSignals = (stateDirectory: string): IdleFillDependencies["signals"] => (signals) => {
  setSignals(stateDirectory, "idle-fill", signals);
  return keptLanding(boardSignalsPath(stateDirectory));
};

/**
 * The host's load and cores, as the pool reads them when the board was made with a reading of its own.
 * @param dependencies what the board was made with
 */
export const hostLoadOf = (dependencies: BoardDependencies): ReadLoad => dependencies.poolDeps?.load ?? (() => ({ load: loadavg()[0], cores: availableParallelism() }));

/**
 * The label the tracker block names the instance's tickets by (`tickets.providers.tracker.ticketLabel`), or null when it names none.
 * @param settings the board's settings
 */
export function trackerLabelOf(settings: TicketSettings): string | null {
  const label = settings.providers.blocks.tracker.settings.ticketLabel?.value;
  return typeof label === "string" && label.trim() !== "" ? label.trim() : null;
}
