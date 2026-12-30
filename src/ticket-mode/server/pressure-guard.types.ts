import type { BoardLoad } from "../board-load/board-load.ts";
import type { LimitsLook } from "../cpu-limits/limits.types.ts";
import type { ForcedSaves } from "../host-pressure/pressure-watch/forced-saves.ts";
import type { PressureWatch } from "../host-pressure/pressure-watch/watch.ts";
import type { Relief } from "../host-pressure/relief.ts";
import type { KeySource } from "../host-pressure/run-keys.types.ts";
import type { Sample } from "../host-pressure/sample.types.ts";
import type { Jobserver } from "../jobserver/service.ts";
import type { MemoryLimits } from "../memory-folder/limits.ts";
import type { LimitSeams } from "../memory-folder/limits.types.ts";
import type { StalledCommands } from "../stalled-commands/watch.ts";
import type { createBoard } from "./create-board.ts";

/** Reads the board once it is made. */
export type BoardRead = () => ReturnType<typeof createBoard>;

/** Writes the CPU limits that a look calls for. */
export type WriteLimits = (look: LimitsLook) => Promise<void>;

/** Writes a line of the guard's log. */
export type LogLine = (line: string) => void;

/** What the pressure guard is made from: what runs are named by, the fleet client's argv and the board's own load. */
export type PressureGuardGiven = Readonly<{ keys: () => Omit<KeySource, "reviewers">; fleetCommand: () => readonly string[]; load: BoardLoad; memoryBase?: string | undefined; memoryBytesUnder?: LimitSeams["bytesUnder"] | undefined }>;

/** The jobserver, the relief and the scan of the forced saves the pressure guard hands out. */
export type PressureGuard = Readonly<{ jobserver: Jobserver; relief: Relief; forcedSaves: Pick<ForcedSaves, "onSample" | "read"> }>;

/** What each look at the host is handed to: the relief, the pressure watch, the stalled commands, the scan of the forced saves, the board's load and the end of cut-off sandboxes. */
export type LookedOn = Readonly<{ relief: Relief; watch: PressureWatch; stalled: StalledCommands; forcedSaves: Pick<ForcedSaves, "onSample" | "read">; load: BoardLoad; memoryLimits?: Pick<MemoryLimits, "onSample">; cutOff?: (sample: Sample) => Promise<void> }>;

/** What the pressure watch is made from: the state directory, the log, the relief and the board. */
export type PressureWatchGiven = Readonly<{ stateDir: string; log: LogLine; relief: Relief; board: BoardRead }>;

/** What the stalled-command guard is made from: the log, the relief, the board and the fleet client's argv. */
export type StalledCommandsGiven = Readonly<{ log: LogLine; relief: Relief; board: BoardRead; fleetCommand: () => readonly string[] }>;
