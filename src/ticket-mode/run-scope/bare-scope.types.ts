import type { Move, ScopeSeams } from "./scope.types.ts";

/** The process that holds a bare scope open: its pid, and what ends it when no scope was made around it. */
export type Keeper = Readonly<{ pid: number; end: () => void }>;

/** Asks the manager for the scope of a move around a pid, and waits until the pid is in it; rejects when it is not. */
export type StartScope = (move: Move, pid: number) => Promise<void>;

/** The bare scope to make: its name, the herdr session its keeper names, and how a scope is started. */
export type BareScope = Readonly<{ seams: ScopeSeams; scope: string; session: string; start: StartScope }>;
