import type { HeldClaim } from "../plan-claims/path-claims.types.ts";

/** The options of a planning run a test builds: the claims the board holds, and the order of its plans. */
export type PlanningRunOptions = { claims?: readonly HeldClaim[]; withoutClaims?: boolean; order?: object };

/** What the claims-retried mark holds: the folders the retry shares. */
export type RetriedClaims = { folders: string[] };
