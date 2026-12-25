import type { ProcessFacts } from "./index.types.ts";

/** The table of the stand-in machine: its processes by pid, and the pids that outlive SIGTERM. */
export type ProcessTable = Readonly<{ table: Map<number, ProcessFacts>; ignoresTerm: readonly number[] }>;
