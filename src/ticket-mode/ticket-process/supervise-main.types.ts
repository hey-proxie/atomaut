import type { ProcessSpec } from "./record.types.ts";
import type { SupervisorSeams } from "./supervisor.types.ts";

/** A process folder's spec, with the machine's own seams for running it. */
export type SupervisedProcess = Readonly<{ spec: ProcessSpec; seams: SupervisorSeams; sayKilled: () => void }>;

/** Takes a chunk of a command's output into the process's log. */
export type ChunkAppend = (chunk: Uint8Array) => void;
