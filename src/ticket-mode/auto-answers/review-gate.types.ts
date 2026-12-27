import type { VerdictRead } from "./verdict.types.ts";

/** The verdict as read for the answerer: Reading 2's words and the spans quoted before Reading 1. */
export type Verdict = Extract<VerdictRead, { reading2: string }>;
