/**
 * The instance's jobserver and the guards each look at the host is handed to: the relief, the pressure watch and the stalled commands.
 */
import { readFile, writeFile } from "node:fs/promises";

import { attempt } from "../../lib/attempt.ts";
import { CpuLimits } from "../cpu-limits/apply.ts";
import { liveMemorySeams } from "../host-memory/reading.ts";
import { fleetWatch } from "../host-pressure/fleet-drivers.ts";
import { ForcedSaves } from "../host-pressure/forced-saves.ts";
import { Relief } from "../host-pressure/relief.ts";
import { liveProcessReads, signalProcess } from "../host-pressure/run-processes.ts";
import type { SliceDirectory } from "../host-pressure/run-processes.types.ts";
import type { Sample } from "../host-pressure/sample.types.ts";
import type { PressureState } from "../host-pressure/state.types.ts";
import { PressureWatch } from "../host-pressure/watch.ts";
import type { WatchSeams } from "../host-pressure/watch.types.ts";
import { Jobserver, unitOfProcess } from "../jobserver/service.ts";
import { liveLimitSeams, MemoryLimits } from "../memory-folder/limits.ts";
import { log } from "../pool/pool-state.ts";
import { endCutOffSandboxes } from "../run-scope/cut-off-sandboxes.ts";
import { isUnitLoaded, liveScopeSeams } from "../run-scope/live.ts";
import { liveGuardReads } from "../stalled-commands/live.ts";
import { StalledCommands } from "../stalled-commands/watch.ts";
import type { BoardRead, LogLine, LookedOn, PressureGuard, PressureGuardGiven, PressureWatchGiven, StalledCommandsGiven, WriteLimits } from "./pressure-guard.types.ts";

/**
 * The instance's jobserver and the pressure guard it hands each look to (HEY-143), for the state at `stateDir`. `board` gives the board once it is made, and `keys` what runs are named by.
 *
 * @param stateDirectory the board's state directory
 * @param board the board, once it is made
 * @param named what runs are named by, and where the fleet client's argv is read
 * @param named.keys what runs are named by
 * @param named.load the board's own load, which says what of the host's stalls the board causes itself (HEY-274)
 * @param named.fleetCommand the argv of the fleet client (`tickets.fleetCommand`), which marks a run that drives the fleet
 * @param named.memoryBase the base of the runs' memory folders, when the host has them (HEY-487)
 * @param named.memoryBytesUnder how big an entry of a memory folder is, for a test's stand-in
 */
export function pressureGuardOf(stateDirectory: string, board: BoardRead, named: PressureGuardGiven): PressureGuard {
  const { sliceDir } = liveMemorySeams();
  const relief = new Relief({ stateDir: stateDirectory, log, sliceDir, write: (path, text) => writeFile(path, text), ownUnit: unitOfProcess(process.pid),
    phaseOf: (unit) => board().pool.phaseOfRun?.(unit) ?? null, tell: (unit, text) => void board().pool.tellRun?.(unit, text),
    fleet: fleetWatch({ processes: liveProcessReads(sliceDir).processes, fleetCommand: named.fleetCommand, waitsOnJob: (unit) => board().pool.waitsOnFleetJob?.(unit) ?? false, now: Date.now }) });
  const looked: LookedOn = { relief, watch: pressureWatchOf({ stateDir: stateDirectory, log, relief, board }), stalled: stalledCommandsOf({ log, relief, board, fleetCommand: named.fleetCommand }), forcedSaves: new ForcedSaves(), load: named.load, cutOff: cutOffOf(sliceDir), ...memoryLimitsOf(named) };
  const jobserver = new Jobserver({ stateDir: stateDirectory, log, keys: () => ({ ...named.keys(), reviewers: board().pool.reviewerRunKeys?.() }),
    own: () => named.load.look(), limits: cpuLimitsOf(log), onStopped: (unit, body) => board().pool.noteCommandStopped?.(unit, body),
    onSample: (sample, state) => afterLook(looked, sample, state) });
  return { jobserver, relief, forcedSaves: looked.forcedSaves };
}

/**
 * What holds the runs' memory folders to their limits at each look, or nothing for a host without them.
 * @param named what the pressure guard is made from
 * @param named.memoryBase the base of the runs' memory folders, when the host has them
 * @param named.memoryBytesUnder how big an entry of one is, for a test's stand-in
 */
const memoryLimitsOf = ({ memoryBase, memoryBytesUnder }: PressureGuardGiven): Pick<LookedOn, "memoryLimits"> =>
  (memoryBase === undefined ? {} : { memoryLimits: new MemoryLimits(memoryBase, liveLimitSeams(log, memoryBytesUnder)) });

/** What ends the cut-off sandboxes of the reviews in the slice of `sliceDirectory` at each look (HEY-610). */
function cutOffOf(sliceDirectory: SliceDirectory): NonNullable<LookedOn["cutOff"]> {
  const seams = { sliceDir: sliceDirectory, read: (path: string) => readFile(path, "utf8"), kill: (pid: number) => signalProcess(pid, "SIGKILL"), log };
  return (sample) => endCutOffSandboxes(seams, sample);
}

/** What writes the CPU limits of each look through the user manager (HEY-477), saying a refusal to `writeLog`. */
function cpuLimitsOf(writeLog: LogLine): WriteLimits {
  const limits = new CpuLimits({ busctl: liveScopeSeams().busctl, isLoaded: isUnitLoaded, log: writeLog });
  return (look) => limits.apply(look);
}

/** Hand a look at the host, `sample` judged `state`, to each of `parts`. The scan of the forced saves, the look at the memory folders and the end of cut-off sandboxes are not waited for, so they hold up nothing else of the look. */
export async function afterLook(parts: LookedOn, sample: Sample, state: PressureState | null): Promise<void> {
  void parts.forcedSaves.onSample(sample);
  void parts.memoryLimits?.onSample();
  void parts.cutOff?.(sample);
  const setAside = state?.setAside ?? [];
  parts.load.noteSetAside(setAside, sample.at);
  await parts.relief.onSample(sample, state);
  await parts.watch.onSample(sample, setAside);
  parts.stalled.onSample(sample);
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
function pressureWatchOf({ stateDir, log: writeLog, relief, board }: PressureWatchGiven): PressureWatch {
  return new PressureWatch({
    stateDir, log: writeLog, ...liveProcessReads(liveMemorySeams().sliceDir), signal: signalProcess,
    held: () => heldStarts(board),
    frozen: () => relief.frozen().map(({ unit }) => unit),
    ...runSeams(board),
  });
}

/**
 * What the pressure watch says to the runs of `board`: a command it stopped, a line to a run's worker, and that a run was told it stalls the disk (HEY-440).
 * @param board the board, once it is made
 */
export function runSeams(board: BoardRead): Required<Pick<WatchSeams, "stopped" | "tell" | "noticed">> {
  return {
    stopped: (unit, body) => board().pool.noteCommandStopped?.(unit, body),
    tell: (unit, text) => void board().pool.tellRun?.(unit, text),
    noticed: (unit) => board().pool.noteDiskSearch?.(unit),
  };
}

/**
 * The guard of the stalled background commands (HEY-367) over the instance's seams.
 *
 * @param parts what the guard is made from
 * @param parts.log where the guard says what it could not do
 * @param parts.relief the relief, which says which runs are frozen
 * @param parts.board the board, once it is made
 * @param parts.fleetCommand the argv of the fleet client
 */
function stalledCommandsOf({ log: writeLog, relief, board, fleetCommand }: StalledCommandsGiven): StalledCommands {
  return new StalledCommands({
    ...liveGuardReads(liveMemorySeams().sliceDir), log: writeLog, fleetCommand,
    frozen: () => relief.frozen().map(({ unit }) => unit),
    tell: async (unit, notice) => (await board().pool.tellStalledCommand?.(unit, notice)) ?? "later",
  });
}

/**
 * How many starts wait on the host, or none before the board is made.
 *
 * @param board the board, once it is made
 */
function heldStarts(board: BoardRead): number {
  const read = attempt(() => board().pool.heldForFit?.().length ?? 0);
  return read.ok ? read.value : 0;
}
