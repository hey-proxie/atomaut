import type { PoolContext } from "../pool/pool-context.ts";
import type { OpenPanes } from "./end-left-scopes.types.ts";

/** One process of the board user's, as the machine shows it. `started` is its start time in clock ticks since boot, which with the pid names it; `startedMs` is when that was, in ms. `cwd` is as `/proc/<pid>/cwd` links it, with ` (deleted)` when it is. `group` is the name of its cgroup. */
export type ProcInfo = Readonly<{ pid: number; ppid: number; started: number; startedMs: number; cwd: string | null; tty: boolean; orphan: boolean; group: string }>;

/** What the pass reads and does on the machine; `live.ts` gives the machine's own. Without `/proc` (macOS) `list` gives none. */
export type ProcessSeams = Readonly<{
  list: () => Promise<readonly ProcInfo[]>;
  signal: (pid: number, signal: "SIGTERM" | "SIGKILL") => void;
  startOf: (pid: number) => Promise<number | null>;
  later: (ms: number, run: () => Promise<void>) => void;
  ownPid: number;
}>;

/** What a pass knows of the board: the worktree root, the units of the live and parked runs, what the open panes show, and the instance's own pid. */
export type StrayWorld = Readonly<{ root: string; live: ReadonlySet<string>; panes: OpenPanes; ownPid: number }>;

/** A process to end, with the run (a ticket or a batch) whose worktree it is in, and whether that directory is deleted. */
export type Stray = Readonly<{ proc: ProcInfo; run: string; deleted: boolean }>;

/** What the pass of a board remembers between passes: the processes seen as strays on the last one, and those already told to end, each by pid and start time. */
export type Memory = { seen: Set<string>; told: Set<string> };

/** What the pass reads and acts through: the board `context` and the machine's `seams`. */
export type Pass = Readonly<{ context: PoolContext; seams: ProcessSeams }>;

/** The strays of one run, to end together. */
export type RunStrays = Readonly<{ run: string; group: readonly Stray[] }>;

/** The working directory of a process, without its ` (deleted)` suffix, and whether it had one. */
export type PlacedPath = Readonly<{ path: string; deleted: boolean }>;

/** What decides whether a process in a worktree is left: whether its run is `running` (live or parked), the `unit` it names, `since` when the run's current scope was made, and whether the directory is `deleted`. */
export type Placing = Readonly<{ running: boolean; unit: string; since: number | undefined; deleted: boolean }>;

/** What is known of the machine for the strays of a pass: the `spared` pids that are never ended, and the time of the newest run scope of each unit (`current`). */
export type StrayKnown = Readonly<{ spared: ReadonlySet<number>; current: ReadonlyMap<string, number> }>;

/** What makes a process never ended: the `spared` pids, and the open `panes` that show its scopes. */
export type SparedWorld = Readonly<{ spared: ReadonlySet<number>; panes: OpenPanes }>;

/** A made-up board for the process tests: its processes, the runs its queue holds as live, and which reads fail. */
export type ProcessBoardSetup = Readonly<{ procs: ProcInfo[]; live?: string[]; listFails?: boolean; panes?: Record<string, string> }>;

/** A process end that is scheduled for later, such as the SIGKILL that follows a SIGTERM. */
export type LaterRun = () => Promise<void>;
