import type { RetroAnswer } from "./figures.types.ts";

/** A route's answer as a test reads it. */
export type Answered = RetroAnswer & { error?: string; items?: string[] };

/** A query the route refuses, and what it says. */
export type RefusedCase = { name: string; query: Record<string, string>; says: RegExp };
