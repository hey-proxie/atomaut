import type { HeldClaim } from "../../plan-claims/path-claims.types.ts";
import type { unclonedNames } from "../pool-org-repos.ts";
import type { BatchBriefGiven, GatheredRun, PlannerRoundGiven } from "../pool-prepare.types.ts";

/** A description's change, from one text to the next. */
export type DescriptionChange = Readonly<{ from: string; to: string }>;

/** What the brief of a planner's round is written from, beside the pool and the run's entry. */
export type PlannerBriefGiven = Readonly<{ run: GatheredRun; planner: PlannerRoundGiven["planner"]; planDir: string; claims: readonly HeldClaim[] }>;

/** What the brief of a batch's planner is written from, beside the pool. */
export type BatchBriefTextGiven = Readonly<Omit<BatchBriefGiven, "context"> & { planDir: string; claims: readonly HeldClaim[]; uncloned: Awaited<ReturnType<typeof unclonedNames>>; notes: string | undefined }>;
