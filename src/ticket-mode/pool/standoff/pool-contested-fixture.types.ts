import type { standoffRun } from "./pool-standoff-fixture.ts";

/** The options of a contested run: the standoff run's, and the block and files it is given. */
export type StandoffRunOptions = Parameters<typeof standoffRun>[0] & Readonly<{ block?: string; files?: readonly string[] }>;

/** The standoff run that a contested fixture's round is started and ended on. */
export type Standing = Awaited<ReturnType<typeof standoffRun>>;

/** The decision, the reason and the plan of a deciding agent's round. */
export type DecidedRound = { decision: string; reason: string; plan?: string };
