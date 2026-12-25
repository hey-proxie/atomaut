import type { FleetWatch } from "./fleet-drivers.types.ts";

/** A frozen run: its unit, since when, what it used, the scopes written, and the board's phase for it then (null for a run the queue does not name). */
export type FrozenRun = Readonly<{ unit: string; since: number; bytes: number; scopes: readonly string[]; phase: string | null }>;

/** What the relief reads and does: the runs' cgroup, a write of one file, the board's phase of a run, a message to its worker, the run it is in itself, where it keeps what it froze, its log, and which runs drive the fleet (none, when absent). */
export type ReliefSeams = Readonly<{
  sliceDir: () => Promise<string | null>;
  write: (path: string, text: string) => Promise<void>;
  phaseOf: (unit: string) => string | null;
  tell: (unit: string, text: string) => void;
  ownUnit: string | null;
  stateDir: string;
  log: (line: string) => void;
  fleet?: FleetWatch;
}>;

/** The units a driving fleet process was given. */
export type DrivingUnits = { units: Set<string> };

/** What writing the freeze of some scopes did: the scopes written, and whether one was refused. */
export type FreezeWrite = { written: readonly string[]; refused: boolean };

/** Whether a queue entry is one of the frozen runs. */
export type FrozenMatch = (entry: Readonly<{ batch?: string; ticket: Readonly<{ key: string }> }>) => boolean;
