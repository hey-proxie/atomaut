import type { CanaryState } from "./org-health/fleet-build-readings.ts";
import type { ReleaseRuns } from "./org-health/release-run-readings.types.ts";
import type { readLanes, pullRequestsOfOthers } from "./work-gate/tick/tick-decisions-and-flags.ts";
import type { rememberOtherScopesRead } from "./work-gate/reads.ts";
import type { Scope } from "./work-gate/vocabulary.ts";

/** A predicate over a row, as `rowsWithOpenPr` answers one. */
export type RowPredicate = (row: any) => boolean;
/** The release runs the org-health tick read, filled in when the read is made. */
export type ReleaseSeen = { runs?: ReleaseRuns | null };
/** The open-offer count the board read gave, filled in when the read is made. */
export type BoardSeen = { offers?: number | null };
/** The inputs of the wait reads made ahead of the decision. */
export type WaitReadsInput = { prs: any[] | null; otherScopes: Parameters<typeof pullRequestsOfOthers>[0]; openRowsRead: any[] | null; state: CanaryState; };
/** The home lanes of one tick, as `readGateTick` read them. */
export type HomeRead = { primaryRead: boolean; promotableRows: unknown; chairmanBlocked: unknown; openRowsRead: unknown; otherScopes: Parameters<typeof rememberOtherScopesRead>[0]; };
/** Another repository's scope, with its lanes read once. */
export type OtherScopeRead = { scope: Scope; read: ReturnType<typeof readLanes>; };
/** The cause an order names: what the order is about, as the decision reports it. */
export type OrderCause = { cause: string };
/** The key of an order, which names the row it is about. */
export type OrderCauseKey = { causeKey: string };
/** One call a batch makes: its arguments, and the repository it is aimed at, when there is one. */
export type RepositoryCall = { args: string[]; repo: string | undefined };
/** Runs a command, aimed at a repository when one is given, and returns its output. */
export type RepositoryRunner = (commandArguments: string[], repository?: string) => string;
