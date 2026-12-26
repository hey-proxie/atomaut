import type { ChildProcess } from "node:child_process";

/** One run's scope being filled: its unit, its allocator and its cgroup directory. */
export type Ramped = Readonly<{ unit: string; child: ChildProcess; dir: string }>;

/** What one allocating run is: its unit, its slice and the stamp it writes. */
export type Allocation = { unit: string; slice: string; stamp: number };

/** A scope a test starts: its unit, its slice and the properties it sets. */
export type ScopeOptions = { unit: string; slice: string; properties?: readonly string[] };

/** A started scope: its child process and the directory it works in. */
export type StartedScope = { child: ChildProcess; dir: string };

/** Whether the condition a wait is for still holds. */
export type Condition = () => boolean;

/** Undoes what a safety net set up. */
export type Cleanup = () => void;
