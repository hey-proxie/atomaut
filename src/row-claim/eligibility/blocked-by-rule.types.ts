import type { GhRunner } from "../overlap/claim-b4-eligibility.types.ts";

/** The claimant's own open pull request, as B2 reads it: its number, its state, and why it is unhealthy. */
export type OwnPrReading = { number: number; state: "OPEN" | "MERGED" | "CLOSED"; reasons: string[]; };

/** A refusal: the claim may not go ahead, and the reason names what is missing. */
export type RefusalVerdict = { ok: false; reason: string; };

/** The `--blocked-by` override the claim accepts: the blocker, the claimant's own PR, and its measurement comment. */
export type OverrideAccepted = { ok: true; blockedByIssueNumber: number; ownPrNumber: number; measurementComment: string; };

/** The verdict on a `--blocked-by` override: accepted, or refused with its reason. */
export type BlockedByOverrideVerdict = OverrideAccepted | RefusalVerdict;

/** A measurement comment found on the claimant's own pull request. */
export type MeasurementFound = { ok: true; comment: string; };

/** The verdict on the measurement comment of the claimant's own pull request. */
export type MeasurementVerdict = MeasurementFound | RefusalVerdict;

/** The verdict on the blocker's open state: open, or refused with its reason. */
export type BlockerOpenVerdict = RefusalVerdict | { ok: true; };

/** The tracker a read is made against, with the `gh` run that makes it. */
export type TrackerRead = { run: GhRunner; repo: string; };

/** The tracker a read is made against, the first one by default, with the `gh` run that makes it. */
export type OptionalTrackerRead = { run: GhRunner; repo?: string; };

/** The numbers a `blocked-by` exception note names: the issue it is blocked by, and the claimant's own pull request. */
export type BlockedByExceptionNoteRequest = { blockedByIssueNumber: number; ownPrNumber: number; };
