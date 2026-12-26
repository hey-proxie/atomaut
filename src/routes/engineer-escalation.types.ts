/** The limits a row's counts are compared with before it escalates. */
export type Caps = { ciFailures: number; turns: number; compactions: number };

/** `model` is the id the worker was started with, or `null` when the record does not say; the three counts are `null` when they could not be read. */
export type Facts = { model: string | null; ciFailures: number | null; turns: number | null; compactions: number | null; escalated?: boolean };

/** Whether a row stays on its worker, with the reason in words, or escalates, with the cap it reached. */
export type Verdict = { action: "stay"; why: string } | { action: "escalate"; reason: string };

/** What the claim-orders record says about one row's claim. */
export type ClaimRecord = { model: string | null; session: string | null; ciFailures: number; escalated: boolean };

/** What {@link claimFacts} has read so far: the row's facts, and the distinct cause keys of its CI failures since the newest start. */
export type ClaimScan = { found: ClaimRecord; failedHeads: Set<string> };

/** A live session's newest start: the row it was started on, and the model it was started with. */
export type NewestArm = { row: number; model: string | null };

/** A live session whose newest start is a Haiku one, and the row it was started on. */
export type HaikuStart = { session: string; row: number };

/** The session that started a row on Haiku, and the cap that made it escalate. */
export type EscalationNoteInput = { session: string; reason: string };

/** The escalated row, why it escalates and when. */
export type EscalationLogInput = { row: number; reason: string; at: number };

/** The turns and compactions a transcript was counted to, or `null` on each when it could not be read. */
export type TurnCounts = { turns: number | null; compactions: number | null };

/** The options of an arm line in a test: the model the worker was started on. */
export type ArmOptions = { model: string | null };

/** The options of the test host: what the ledger starts with, which halves break, and what the transcript reads. */
export type RigOptions = {
  records?: string[];
  closeFails?: boolean;
  unreadable?: boolean;
  createFails?: boolean;
  neverReady?: boolean;
  // eslint-disable-next-line clean-code/ts-no-null-and-undefined -- left out, the rig reads its default counts; null is the production SeatCountsReader's answer when no transcript names the seat (wake/index.types.ts), which the SEAM test passes
  counts?: TurnCounts | null;
  live?: string[];
};
