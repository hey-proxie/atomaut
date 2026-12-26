import type { ClaimedRow } from "../pull-request-spawn-orders.ts";
import type { ClaimOrder } from "../pull-request-spawn-orders/spawn-seams.types.ts";
import type { RowRef } from "../exit-and-limits.ts";
import type { Routed } from "../../routes/engineer-route-program.ts";
import type { RefusalOutcome } from "../index.types.ts";
import type { PathTest } from "../pull-request-spawn-orders/spawn-preconditions.types.ts";
import type { LaunchedDirectory } from "./claim-launch-and-release.types.ts";
import type { KeptClaim } from "./kept-trees-and-claim-target.types.ts";
import type { RouteKey } from "./spawn-claimability-and-refusals.types.ts";
import type { RowForTier } from "./tier-and-route-of-rows.types.ts";

/** One process run, without `execFileSync`'s throw: the status decides what a claim MEANS, so it is read, not caught. */
export type Exec = (command: string, arguments_: string[], options: { cwd: string, env: Record<string, string> }) => { status: number | null, output: string };

/** Reads the clone of a keyed tracker's repository, or the refusal that says there is none. */
export type CloneOfKey = (key: string) => { clone: string; } | RefusalOutcome;

/** Reads the worktree a release left for a row, if there is one. */
export type KeptReader = (row: number) => KeptClaim | null;

/** The options of the spawner's claim, each one a seam with its default. */
export type ClaimerOptions = { exec?: Exec; exists?: PathTest; worktreesDir?: string; primary?: string; cloneOf?: CloneOfKey;
  settle?: (role: string) => void; kept?: KeptReader; forget?: (row: number) => void;
  readRow?: (row: number, key?: string) => RowForTier; switchPath?: string; routes?: ReadonlyMap<RouteKey, Routed>; };

/** The seams a claim is made through, each with its default. */
export type ClaimSeams = Pick<Required<ClaimerOptions>, "exec" | "exists" | "worktreesDir" | "primary" | "cloneOf" | "settle" | "kept" | "forget">;

/** What a claim that landed and created its tree needs to finish: the claim, the row's key and number, what the claim command printed, and the forgetter of kept records. */
export type LandedPr = Readonly<{ claimed: ClaimedRow; key: string; row: number; ran: ReturnType<Exec>; forget: (row: number) => void; }>;

/** What a claim that did not hold is reported with: the row's ref, the role and env it was claimed as, the spawner, the claim itself and what the claim command printed. */
export type UnheldPr = Readonly<{ ref: RowRef; role: string; env: Record<string, string>; exec: Exec; claimed: ClaimedRow; ran: ReturnType<Exec>; }>;

/** The order being claimed, for a role, under an environment, with the seams the claim goes through. */
export type ClaimOrderGiven = { order: ClaimOrder; role: string; env: Record<string, string>; seams: ClaimSeams; };

/** A claim made in its launch directory: the row, the order, the role, the environment, the launch, the clone it is in, and the seams. */
export type ClaimInLaunchGiven = { ref: RowRef; order: ClaimOrder; role: string; env: Record<string, string>; launch: LaunchedDirectory; clone: string; seams: ClaimSeams; };

/** A claim to release: the claim, the role it was made as, the environment it ran under, and the runner of the release's command. */
export type ReleaseGiven = { claimed: ClaimedRow; role: string; env: Record<string, string>; exec: Exec; };
