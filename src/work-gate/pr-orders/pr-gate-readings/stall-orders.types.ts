import type { HungCheck } from "./pr-check-readings.types.ts";
import type { PrOwner } from "./pr-owner-ladder.types.ts";

/** A `pr-…` order a stalled or conflicted pull request produces: its session, cause, subject, discriminator, prompt and key. */
export type StallOrder = { session: string; cause: string; subject: string; discriminator: string; prompt: string; causeKey: string; };

/** The seams of `stalledPrOrders`: the required checks, the reasons to keep and the clock. */
export type StalledPrOptions = { required?: string[] | null; reasons?: readonly string[] | null; nowMs?: number; };

/** The words of a conflict order: the owner's standing and ownership sentence. */
export type ConflictWords = { session: string; standing: string; ownership: string; };

/** The inputs of `conflictPrompt`: the pull request, its short head, and the standing and ownership sentences. */
export type ConflictPromptInput = { pr: any; head8: string; standing: string; ownership: string; };

/** The inputs of `stallSentenceOrder`: the stall's reason, cause, owner and the hung check, if any. */
export type StallSentenceInput = { reason: string; cause: string; owner: PrOwner; hung: HungCheck | null; };

/** The ejection record of a pull request the queue ejected: when, which run, and the tests it failed. */
export type EjectionRecord = { removedAt?: string | null; runId?: number | null; failingTests?: string[] | null; };
