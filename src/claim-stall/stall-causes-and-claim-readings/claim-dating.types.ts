import type { Claim } from "../../pulls/pr-ownership.types.ts";
import type { ClaimRecord } from "../../claims/claim-record.types.ts";
import type { Run } from "../../ci-failure-class/shared-failure-groups.types.ts";
import type { HostReads } from "./git-reads.types.ts";
import type { ClaimInput, MergedPr } from "./claim-types.types.ts";

/** Reads the time a claim's session label was added, or `null` when it cannot be read. */
export type LabelledAtReader = () => number | null;
/** A merged pull request, with the repository key it came in when it had one. */
export type MergedPrWithRepository = MergedPr & { repoKey?: string };
/** The inputs of the landed work of a claim: the merged pull requests, the claimant, the record, the reads and the label reader. */
export type LandedWorkInput = { merged: MergedPrWithRepository[]; claimant: Claim; record: ClaimRecord; io: HostReads; labelledAt: LabelledAtReader };
/** The newest merged pull request of a claim, as the claim's facts record it. */
export type NewestMerged = { number: number; mergedAt: string; repoKey?: string; headRefName?: string };
/** The merged pull request a claim's work landed in, or the reason it is held back. */
export type LandedWork = { merged: NewestMerged | null; held: string | null };
/** The inputs of the stall clock of a claim. */
export type ClockInput = { record: ClaimRecord; input: ClaimInput; io: HostReads; labelledAt: LabelledAtReader };
/** The stall clock of a claim: when it starts, and the reason it is held if the label could not be read. */
export type ClaimClock = { at: number; held: string | null };
/** The command runner the code host's reads go through: its arguments in, its stdout out. */
export type CommandRun = Run;
