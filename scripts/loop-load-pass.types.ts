import type { ChildProcess } from "node:child_process";

/** The board's pass, and a look at the board: each called on a timer. */
export type Pass = () => void;

/** The files the test and the board speak through: the one whose arrival asks for the pass, and the one the board writes when it has settled. */
export type PassFiles = Readonly<{ start: string; settled: string }>;

/** What the preload keeps of the board: its files, the programs running and ever started, the pass the board set on its interval, and whether it was made. */
export type PassState = PassFiles & { running: number; started: number; pass: Pass | undefined; isMade: boolean };

/** What the looks at the board remember: how many in a row found it quiet, and the programs started by the last one. */
export type Look = { quiet: number; seen: number };

/** Says that a program was started (1) or ended (-1). */
export type Tell = (change: 1 | -1) => void;

/** `ChildProcess.prototype`, whose `spawn` every asynchronous start goes through. */
export type Spawning = { spawn: (this: ChildProcess, options: unknown) => unknown };
