/** A process's CPU use: its command name, and its percent. */
export type CpuConsumer = { command: string; cpu: number; };

/** A process read from `ps`: its pid, and its CPU use. */
export type ProcessReading = CpuConsumer & { pid: string; };

/** A process known only by its command name. */
export type RunningCommand = { command: string; };

/** The two counts that judge contention, each null when it could not be read. */
export type HostCounts = { load: number | null; gitProcesses: number | null; };

/** Whether the host is contended, and which readings are missing (`unknown`). */
export type HostContention = { contended: boolean; unknown: string[]; };

/** The failure of an `execFileSync` call: its exit status, when one was given. */
export type ExecFailure = { status?: number; };

/**
 * `load` and `gitProcesses` are nullable even though `os.loadavg()` cannot fail today, so a reader cannot take a missing reading for `false` in `host.load > LOAD_CEILING`.
 */
export type HostState = {
  compressedMb: number; inactiveMb: number; freeMb: number; pageouts: number;
  load: number | null; gitProcesses: number | null; worktrees: number;
  topConsumers?: ProcessReading[] | null;
};
