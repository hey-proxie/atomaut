/**
 * The instance's jobserver and the two guards each look at the host is handed to: the relief and the pressure watch.
 */
import { writeFile } from "node:fs/promises";
import { attempt } from "../../lib/attempt.ts";
import { BoardLoad } from "../board-load/board-load.ts";
import { fleetWatch } from "../host-pressure/fleet-drivers.ts";
import { Relief } from "../host-pressure/relief.ts";
import type { KeySource } from "../host-pressure/run-keys.ts";
import { liveProcessReads, signalProcess } from "../host-pressure/run-processes.ts";
import type { Sample } from "../host-pressure/sample.ts";
import type { PressureState } from "../host-pressure/state.ts";
import { PressureWatch } from "../host-pressure/watch.ts";
import { liveMemorySeams } from "../host-memory/reading.ts";
import { Jobserver, unitOfProcess } from "../jobserver/service.ts";
import type { createBoard } from "./create-board.ts";

/**
 * The instance's jobserver and the pressure guard it hands each look to (HEY-143), for the state at `stateDir`. `board` gives the board once it is made, and `keys` what runs are named by.
 *
 * @param stateDir the board's state directory
 * @param board the board, once it is made
 * @param named what runs are named by, and where the fleet client's argv is read
 * @param named.keys what runs are named by
 * @param named.load the board's own load, which says what of the host's stalls the board causes itself (HEY-274)
 * @param named.fleetCommand the argv of the fleet client (`tickets.fleetCommand`), which marks a run that drives the fleet
 */
export function pressureGuardOf(stateDir: string, board: () => ReturnType<typeof createBoard>, named: Readonly<{ keys: () => Omit<KeySource, "reviewers">; fleetCommand: () => readonly string[]; load: BoardLoad }>): Readonly<{ jobserver: Jobserver; relief: Relief }> {
  const log = (line: string): void => void process.stderr.write(`ticket:serve: ${line}\n`);
  const relief = new Relief({ stateDir, log, sliceDir: liveMemorySeams().sliceDir, write: (path, text) => writeFile(path, text), ownUnit: unitOfProcess(process.pid),
    phaseOf: (unit) => board().pool.phaseOfRun?.(unit) ?? null, tell: (unit, text) => void board().pool.tellRun?.(unit, text),
    fleet: fleetWatch({ processes: liveProcessReads(liveMemorySeams().sliceDir).processes, fleetCommand: named.fleetCommand, waitsOnJob: (unit) => board().pool.waitsOnFleetJob?.(unit) ?? false, now: Date.now }) });
  const watch = pressureWatchOf({ stateDir, log, relief, board });
  const jobserver = new Jobserver({ stateDir, log, keys: () => ({ ...named.keys(), reviewers: board().pool.reviewerRunKeys?.() }),
    own: () => named.load.look(),
    onSample: (sample, state) => afterLook({ relief, watch, load: named.load }, sample, state) });
  return { jobserver, relief };
}

/** What each look at the host is handed to: the board's load, which keeps the stalls it caused, and the two guards. */
type LookedOn = Readonly<{ relief: Relief; watch: PressureWatch; load: BoardLoad }>;

/** Hand a look at the host, `sample` judged `state`, to each of `parts`. */
async function afterLook(parts: LookedOn, sample: Sample, state: PressureState | null): Promise<void> {
  const setAside = state?.setAside ?? [];
  parts.load.noteSetAside(setAside, sample.at);
  await parts.relief.onSample(sample, state);
  await parts.watch.onSample(sample, setAside);
}

/**
 * The pressure watch (HEY-159) over the instance's seams: the board's held starts, the runs' processes as `/proc` shows them, and the signals to send to one.
 *
 * @param parts what the watch is made from
 * @param parts.stateDir the board's state directory, where its signals are written
 * @param parts.log where the watch says what it did
 * @param parts.relief the relief, which says which runs are frozen
 * @param parts.board the board, once it is made
 */
function pressureWatchOf({ stateDir, log, relief, board }: Readonly<{ stateDir: string; log: (line: string) => void; relief: Relief; board: () => ReturnType<typeof createBoard> }>): PressureWatch {
  return new PressureWatch({
    stateDir, log, ...liveProcessReads(liveMemorySeams().sliceDir), signal: signalProcess,
    held: () => heldStarts(board),
    frozen: () => relief.frozen().map(({ unit }) => unit),
    stopped: (unit, body) => board().pool.noteCommandStopped?.(unit, body),
    tell: (unit, text) => void board().pool.tellRun?.(unit, text),
  });
}

/**
 * How many starts wait on the host, or none before the board is made.
 *
 * @param board the board, once it is made
 */
function heldStarts(board: () => ReturnType<typeof createBoard>): number {
  const read = attempt(() => board().pool.heldForFit?.().length ?? 0);
  return read.ok ? read.value : 0;
}
