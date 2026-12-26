import type { readFileSync } from "node:fs";

/** The files the active drain is read from: the cycle ledger, the sessions file, and the reader of the ledger. */
export type DrainPaths = { cycles: string; sessions?: string | URL; read?: typeof readFileSync; };

/** The roster as the drain reads it: its live entries, with the flag that marks a role `drain`. */
export type RosterDrain = { live: { name: string, role: string, drain?: boolean }[] };

/** The current run of clean cycles, and whether the ledger has no line at all (which is not a run of zero). */
export type CleanRun = { run: number; empty: boolean; };

/** What `spawn:cycles` prints: its exit code, its standard output, and its standard error. */
export type CyclesReport = { exit: number; stdout: string; stderr: string; };
