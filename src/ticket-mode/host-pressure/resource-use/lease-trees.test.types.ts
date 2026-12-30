import type { ProcSeams } from "../host-readings/run-processes.types.ts";

/** A made-up process: its parent, its cgroup, its private memory and swap, the clock ticks of CPU it has used, and whether the listing of `/proc` shows it. */
export type MadeProcess = Readonly<{ ppid: number; cgroup: string; anon: number; swap?: number; isListed?: boolean; ticks?: number }>;

/** A made-up cgroup's figures; with no `current` it has no memory controller, and with a `usec` that is "unfigured" no `cpu.stat`. */
export type MadeCgroup = Readonly<{ current?: number; inactiveFile?: number; swap?: number; usec?: number | "unfigured" }>;

export type MadeHost = Readonly<{
  procs: ProcSeams;
  process: (pid: number, made: MadeProcess) => void;
  cgroup: (path: string, made: MadeCgroup) => void;
  end: (pid: number) => void;
  remove: (path: string) => void;
  fail: (path: string, code: string) => void;
  mend: (path: string) => void;
}>;

/** The processes, cgroups and failing paths of a made-up host. */
export type MadeFiles = Readonly<{ processes: Map<number, MadeProcess>; cgroups: Map<string, MadeCgroup>; failures: Map<string, string> }>;
