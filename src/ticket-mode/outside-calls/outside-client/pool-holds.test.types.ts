import type { ProgramExit } from "../outside-client.types.ts";

/** What a test's call names: what it answers, its allowance, and whether it is made once. */
export type Calling = Readonly<{ exit?: ProgramExit; pool?: string; once?: boolean }>;
