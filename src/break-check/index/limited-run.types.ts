/** The shapes of a command held to limits: its scope, its processes and what it printed. */
import type { UnitControl } from "../../ticket-mode/jobserver/index.types.ts";
import type { Stop } from "../index.types.ts";

/** How a command ended, and the last of what it printed where that was asked for. */
export type LimitedEnd = Readonly<{ stopped: Stop | null; code: number | null; output: string }>;

/** What one run is held to: `timeLimitMs` null for none, and `quotaPercent` the CPU time of its scope as percent of one core, absent for no quota. */
export type Limits = Readonly<{ memoryBytes: number; timeLimitMs: number | null; quotaPercent?: number }>;

export type LimitedRun = Limits & Readonly<{
  command: readonly string[];
  cwd: string;
  environment: NodeJS.ProcessEnv;
  /** The name of the systemd scope to run in, or null where none can be made. */
  scope: string | null;
  control: UnitControl;
  /** Aborts when the whole run's time ends, or break-check is stopped. */
  signal: AbortSignal;
  /** What `systemd-run` is given beside the scope's name and properties. */
  scopeOptions?: readonly string[];
  /** Whether the last of what it prints is kept. */
  isCaptured?: boolean;
}>;

/** A process of the host, with its resident memory. */
export type HostProcess = Readonly<{ pid: number; parent: number; bytes: number }>;

/** How a child process ended. */
export type Ended = Readonly<{ code: number | null; signal: NodeJS.Signals | null }>;

/** The run of break-check that names a scope: the unit of the ticket's run it is in, if any, when it made its first name, in ms, its process, and its own cgroup, if it can be read. */
export type ScopeNaming = Readonly<{ unit: string | undefined; since: number; pid: number; cgroup?: string }>;

/** The last of what a command printed, once it ended. */
export type KeptOutput = () => Promise<string>;

/** What is done with a run whose signal aborts before it ends. */
export type OnAbort = () => void;

/** A scoped command that ended, and what it printed. */
export type ScopedEnd = Readonly<{ ended: Ended; output: KeptOutput }>;

export type Kept = () => string;
