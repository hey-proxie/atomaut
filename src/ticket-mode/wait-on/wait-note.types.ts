import type { Judged } from "./wait-verdict.types.ts";

/** What a wait is judged against when it is checked for a stall: the stall time and the judgment, if any. */
export type StallCheck = { stallMs: number; judged: Judged | null };
