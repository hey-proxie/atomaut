import type { LineSay } from "./start-exit.types.ts";

/** How a child program ended: its exit status, or the error that stopped it from running. */
export type ProgramOutcome = { status: number | null; error?: Error };

/** Runs a program, and answers how it ended. */
export type ProgramRunner = (program: string) => Promise<ProgramOutcome> | ProgramOutcome;

/** Receives the outcome of a child program that has ended. */
export type ProgramOutcomeHandler = (outcome: ProgramOutcome) => void;

/** The options of the start-up check: where its report is written, and how its child program runs. */
export type GhWrapperCheckOptions = { err?: LineSay; run?: ProgramRunner };
