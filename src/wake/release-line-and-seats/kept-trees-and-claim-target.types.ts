/** The types of kept-trees-and-claim-target.ts. */
import type { RowRef } from "../exit-and-limits.ts";
import type { ClaimedRow } from "../pull-request-spawn-orders.ts";
import type { Exec } from "./claim-spawner.types.ts";

/** A tree a release left behind, and whose it was -- what the respawn's claim adopts. */
export type KeptClaim = { worktree: string, branch: string, from: string, at: number, why: string, dirty: number, unpushed: number, replaces?: boolean };

/** An order whose closed pull requests' branches it replaces. */
export type ReplacingOrder = { replaces?: { branch: string; }[]; };

/** The seams the git reads of a kept tree go through: the git runner, the primary checkout, and the environment. */
export type KeptTreeReadOptions = { exec: Exec; primary: string; env: Record<string, string>; };

/** One worktree block of git's listing, with the branches the order replaces. */
export type WorktreeBlockInput = { block: string; wanted: string[]; exec: Exec; env: Record<string, string>; };

/** The seams a kept record is settled through: the path check, the git runner, the primary checkout, the environment, and the drop. */
export type SettleGoneKeptOptions = { exists: (path: string) => boolean; exec: Exec; primary: string; env: Record<string, string>; forget: () => void; };

/** What settling a kept record gives back: the record still good to adopt, and what a dropped one cost. */
export type SettledKeptClaim = { left: KeptClaim | null; note: string | null; };

/** The order and the facts a claim's tree is chosen from. */
export type ClaimTargetInput = {
        ref: RowRef; order: { title?: string; }; role: string; launchDir: string; worktreesDir: string; left: KeptClaim | null;
        exists: (path: string) => boolean;
    };

/** The claim's row, and the arguments row-claim is given for it. */
export type ClaimTarget = { claimed: ClaimedRow; args: string[]; };

/** The facts row-claim's arguments are made from. */
export type RowClaimArgumentsInput = { row: number; key: string; role: string; branch: string; adopting: KeptClaim | null; qualified: string; };

/** A tracker key's clone on the host, or the refusal that says there is none. */
export type KeyedCloneResult = { clone: string; } | { refusal: string; };
