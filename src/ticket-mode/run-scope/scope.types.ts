import type { UnitSeams } from "../ticket-process/machine.types.ts";
import type { Keeper } from "./bare-scope.types.ts";
import type { Failure } from "./forget-failed-scopes.types.ts";

/** Whether the user manager still has `unit` loaded; rejects when it cannot be asked. */
export type IsLoaded = (unit: string) => Promise<boolean>;

/** What scoping a run reads and does on the machine. `live.ts` gives the machine's own; a test gives fakes. */
export type ScopeSeams = Readonly<{
  /** `busctl` with `commandArguments`; rejects with what it said. */
  busctl: (commandArguments: readonly string[]) => Promise<void>;
  isLoaded: IsLoaded;
  /** A file's text; throws when it cannot be read. */
  read: (path: string) => string;
  /** A directory's entries; throws when it cannot be read. */
  list: (path: string) => readonly string[];
  write: (path: string, text: string) => void;
  /** Make the control group at `path`; one that is there is kept, and it throws otherwise. A host that has no such call gives no run's scope its groups (HEY-612). */
  makeGroup?: (path: string) => Promise<void>;
  /** Start a process that holds a bare scope open, naming the herdr `session`; rejects with what it said. A host that has no such call gives no run a bare scope (HEY-676). */
  startKeeper?: (session: string) => Promise<Keeper>;
  wait: (ms: number) => Promise<void>;
  /** The run scopes in the runs' slice now, each with how many processes it holds; rejects with what it said. A host that has no such read ends no left scope (HEY-244). */
  scopes?: () => Promise<readonly SliceScope[]>;
  /** Have the user manager forget the failed `unit`; rejects with what it said. */
  resetFailed?: (unit: string) => Promise<void>;
  /** The units of the tickets' own processes (HEY-261). A host that has no such read stops none. */
  processes?: UnitSeams;
}>;

/** What a stop of a scope did: `gone` is a scope that had ended before the manager was asked. */
export type ScopeStop = "stopped" | "gone";

/** One scope of the runs' slice: its unit name, how many processes it holds, and, where the machine reads them, the herdr sessions their environments name and their command names (HEY-292). */
export type SliceScope = Readonly<{ name: string; processes: number; sessions?: readonly string[]; commands?: readonly string[]; failed?: Failure }>;

/** The run to put in a scope: its unit, when that is done (which makes the scope's name its own), its pane's shell and its herdr session. */
export type RunShell = Readonly<{ unit: string; at: number; shellPid: number; session: string }>;

/** A scope being filled: its name, whether a cgroup is one its processes are moved out of, and the group of the scope they are moved to, when not the scope itself. */
export type Move = Readonly<{ seams: ScopeSeams; scope: string; isLeft: (cgroup: string | null) => boolean; group?: string }>;

/** Takes one process, by its pid, and answers why it stayed outside its scope, or null when it did not. */
export type PidTake = (pid: number) => Promise<string | null>;

/** Reads one value, when it is asked for. */
export type ReadOnce<T> = () => T;
