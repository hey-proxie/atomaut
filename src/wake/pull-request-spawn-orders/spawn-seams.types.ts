import type { ClaimedRow } from "../../ticket-mode/seat-prompt/delivered-text.types.ts";
import type { TierProfile } from "../../worker-profile.ts";

/** An order a spawn is made for: its cause key, and whether it starts fresh rather than resuming. */
export type StartFreshOrder = { causeKey: string; startFresh?: boolean; };

/** A branch a claimed row replaces. */
export type ReplacedBranch = { branch: string; };

/** The order a claim is made for: its cause key, its title, and the branches it replaces. */
export type ClaimOrder = { causeKey: string, title?: string, replaces?: ReplacedBranch[] };

/** The words a claim gives when it refused. */
export type ClaimRefusal = { refusal: string };

/** What `spawnWorker` tells when the CLAIM itself refused a chairman row's start: the order, and the claim's own words ({@link sayClaimRefusal}). */
export type ClaimRefused = (order: StartFreshOrder, refusal: string) => void;

/** The gate `spawnWorker` asks about a claimed tree, and the writer it tells when it refuses ({@link sayToolchainRefusal}). */
export type ToolchainGate = { reason: (tree: string, install?: string) => string | null; refused: (order: StartFreshOrder, reason: string) => void; };

/** The claim a spawn makes before it has a pane, and the release for a spawn that fails after it. */
export type SpawnClaimer = { claim: (order: ClaimOrder, role: string, environment: Record<string, string>) => ClaimedRow | ClaimRefusal, release: (claimed: ClaimedRow, role: string, environment: Record<string, string>) => string,
  /** The Haiku profile for the claimed row, or `null` for the ordinary one (a11ign/a11ign#4382). Absent on a claimer that does not tier. */
  tier?: (claimed: ClaimedRow) => TierProfile | null, };
