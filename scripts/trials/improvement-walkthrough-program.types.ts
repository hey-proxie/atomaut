import type { Board } from "../../src/ticket-mode/improvements/sources.types.ts";

export type Write = (text: string) => void;

/** How many made-up holdout cases a walk is tried on, and what it prints through. */
export type Walk = Readonly<{ cases: number; write: Write }>;

/** The folder a walk makes everything in, its cases and what marks and prints each line. */
export type Made = Readonly<{ root: string; cases: number; say: Write }>;

/** The stand-in board and atomaut checkout of a walk. */
export type World = Made & Readonly<{ board: Board; source: string }>;

/** The target repository, and the commit a trial starts from. */
export type Target = Readonly<{ repository: string; preWork: string }>;
