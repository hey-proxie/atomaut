import type { SpareInstance } from "../exit-and-limits.types.ts";

/** A family a spare role declares: the prefix its members share, and the number they count from. */
export type SpareFamily = { prefix: string; from: number; };

/** The spare roles the roster marks: the addresses it names, and the families it declares. */
export type SpareEntries = { addresses: string[]; families: SpareFamily[]; };

/** The roster file as the spare roles are read from it: its live entries, with the fields that mark a spare. */
export type SpareRoster = { live: { name: string, role: string, spare?: boolean, family?: SpareFamily }[] };

/** One worktree a spawned instance made: its path, whether it is clean, and whether it is merged into `origin/main`. */
export type SpareWorktree = { path: string, clean: boolean | "unknown", merge: "merged" | "not-merged" | "unknown" };

/** Whether a spare is ended this tick: not ended and why, or ended, and `failed` when it never claimed a row. */
export type SpareVerdict = { end: false; why: string; } | { end: true; failed?: string; };

/** The facts that decide whether a spare seat is ended this tick: its herdr status, the instance, the rows it holds, and the clock. */
export type SpareDecisionGiven = {
  status: string; instance: SpareInstance; held: number[]; now: number; claimBoundMs?: number; paneless?: boolean; rowsClosed?: boolean;
};

/** The facts of a paneless spare: the rows it holds now, the instance, and whether every row it held is read closed. */
export type PanelessFacts = { held: number[]; instance: SpareInstance; rowsClosed: boolean; };

/** A row an engineer role held, with its state. */
export type CycleRow = { number: number; state: string; };

/** The facts of one spawn-and-teardown cycle: the engineer role, the rows it held, the rows still labelled with its session, and its worktrees. */
export type CycleFacts = { role: string; rows: CycleRow[]; held: number[]; worktrees: SpareWorktree[]; };

/** Whether one spawn-and-teardown cycle was clean, and why. */
export type CycleVerdict = { clean: boolean; why: string; };
