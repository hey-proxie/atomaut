import type { TrackerRow } from "./merged-and-open-row-reads.types.ts";
import type { homeProjectDeclaration } from "../project/project-config.ts";
import type { idleClaimedHours } from "../claims/idle-claim-incident.ts";
import type { Agent } from "../claims/idle-claimant.types.ts";
import type { StallState } from "../claim-stall/stall-causes-and-claim-readings.ts";
import type { RetroReads } from "./retro-read-seams.types.ts";

/** A pull request as the merged count reads it: its number, when it opened and when it merged. */
export type MergedPullRequestTimes = { number: number; createdAt: string; mergedAt: string; };

/** The merged pull requests of a window: how many merged in it, and the median minutes from open to merge (`null` for none). */
export type MergedStats = { count: number; medianMinutes: number | null; };

/** A stretch in which the Claude allowance held Claude work, clipped to the window it was read for. */
export type PausedInterval = { from: number; to: number; };

/** The pause read for the window and the window before it: `null` when the log is unknown, and a share of 0 to 1 for each. */
export type PauseReading = { intervals: PausedInterval[]; current: number; previous: number; };

/**
 * `mergedRepositories` is the population PRs-merged counted (#3593); a reading without it counted the primary alone
 */
export type Reading = { date: string, numbers: Record<string, number | null>, mergedRepositories?: string[] };

/** The `comments` connection of a closed shared-failure row, as the row read carries it. */
export type CommentsConnection = { totalCount?: unknown; nodes?: unknown[]; };

/** The arguments of the safety-check denial read: the window's start and the transcript root (the Claude projects folder by default). */
export type SafetyCheckDenialsArguments = { since: number; root?: string; };

/** The inputs of the live read of the idle-claim incidents. */
export type IdleClaimsArguments = { now: number; stateDir: string; openPrs: any[] | null; agents: Agent[] | null; };

/** The worker-hours idle on a claimed row, for the report (`idleClaimedHours`'s result). */
export type IdleClaimedHours = ReturnType<typeof idleClaimedHours>;

/** The inputs of the live read of worker-hours idle on a claimed row. */
export type IdleClaimedHoursArguments = {
  now: number;
  stateDir: string;
  declaration?: ReturnType<typeof homeProjectDeclaration>;
  read?: (arguments_: string[]) => any[] | null;
  memory?: RetroReads;
};

/** The inputs of the live read of the underspecified stops. */
export type UnderspecifiedArguments = {
  now: number;
  declaration?: ReturnType<typeof homeProjectDeclaration>;
  read?: (arguments_: string[]) => any[] | null;
};

/** The gate's memory of one row, as the idle-run read takes it from `claim-stalls.json`. */
export type StallEntry = StallState[string];

/** One parsed pause line: the kind of event it records and the time it happened, in epoch ms. */
export type PauseEvent = { kind: "enter" | "leave"; at: number; };

/** A pause line as it parses from JSON, before its fields are known to be right. */
export type ParsedPauseLine = { kind?: unknown; at?: unknown; };

/** A tracker row that carries a claim: its claim time (`null` when it could not be dated), held by one session. */
export type ClaimedTrackerRow = TrackerRow & { claim: { claimedAt: number | null } };
