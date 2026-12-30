import type { GhCases } from "../../../../src/pulls/auto-arm-sweep-process.test.support.types.ts";
/** What a sweep wrote while it ran: each line put to the console, and each argument list `gh` was asked. */
export type Heard = { said: string[]; calls: string[] };

/** The arguments of a sweep of one repository, answering `gh` from the table of cases. */
export type SweepHereOptions = { repo: string; cases: GhCases };

/** The arguments of a sweep of one repository, into the record of what it heard. */
export type SweepRecordOptions = { repo: string; record: Heard };

/** The arguments of the stand-in plugin: the table of cases, and the record its lines and calls are put in. */
export type StandInOptions = { cases: GhCases; record: Heard };

/** The lines a sweep is given the chance to write to, for one repository. */
export type SaidOptions = { repo: string; said: string[] };

/** What the stand-in `gh` answers for one call: its status, what it printed, and what it said on stderr. */
export type GhAnswer = { status: number; stdout: string; stderr: string };

/** Puts back what a sweep changed: the console, and the environment variables it set. */
export type Restore = () => void;
