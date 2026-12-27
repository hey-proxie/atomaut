import type { readFileSync } from "node:fs";

/** The files the active drain is read from: the cycle ledger, the sessions file, and the reader of the ledger. */
export type DrainPaths = { cycles: string; sessions?: string | URL; read?: typeof readFileSync; };

/** The roster as the drain reads it: its live entries, with the flag that marks a role `drain`. */
export type RosterDrain = { live: { name: string, role: string, drain?: boolean }[] };
