/**
 * Types of `trial-main.ts`.
 */
export type TrialOptions = Readonly<{ notes: string; goal: string; clones: string; at: string; "max-usd": string; out: string; "open-tickets"?: string; again?: boolean }>;

/** The text options as `parseArgs` takes them. */
export type TextOptions = Record<Exclude<keyof TrialOptions, "again">, { type: "string" }>;
