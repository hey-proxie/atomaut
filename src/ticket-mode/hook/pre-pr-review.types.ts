import type { HookResult } from "./refusal.types.ts";

/** The verdict a hook call got, and the call it was got by: the review gate is applied only when that verdict lets the call run. */
export type ReviewedVerdictCall = Readonly<{ toolName: string; input: Record<string, unknown>; ticketDir: string; verdict: HookResult }>;

/** The pre-PR review setting as `prReviewSetting` reads it: the review skill it names, or why it cannot be read. */
export type PrReviewSetting = { skill: string | null; problem?: string };

/** Reads the text of a file at a path. */
export type ReadText = (path: string) => string;

/** The arguments of the review gate: the tool, its input, the run's folder, and the review skill the setting names. */
export type PrReviewGateCall = Readonly<{ toolName: string; input: Record<string, unknown>; ticketDir: string; skill: string }>;

export type ReviewLogRead = { events: string[] } | { problem: string };

/** The calls the pre-PR review's gate is given: the tool, its input, the run's folder, and the review setting it reads. */
export type PrReviewCall = Readonly<{ toolName: string; input: Record<string, unknown>; ticketDir: string; review: PrReviewSetting }>;
