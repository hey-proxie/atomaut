/**
 * Types of `simulate.ts`: the made-up cases the two strategies are compared on.
 */
import type { Built } from "./competition.types.ts";

/** How many cases are alike, and what each builder does on them. */
export type CaseGroup = Readonly<{ count: number; builds: readonly [Built, Built] }>;

/** Whether a trial passed, and what it used. */
export type Made = Readonly<{ isPassed: boolean; costUsd: number; tokens: number; wallMs: number }>;

export type Print = (text: string) => void;
