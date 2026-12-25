/**
 * The types a spawn is given by its caller: the claim it makes, the gate on a claimed tree, and the writer of a refused claim.
 */
import type { ClaimedRow } from "../../ticket-mode/seat-prompt/delivered-text.types.ts";
import type { TierProfile } from "../../worker-profile.ts";

/** What `spawnWorker` tells when the CLAIM itself refused a chairman row's start: the order, and the claim's own words ({@link sayClaimRefusal}). */
export type ClaimRefused = (order: { causeKey: string; startFresh?: boolean; }, refusal: string) => void;

/** The gate `spawnWorker` asks about a claimed tree, and the writer it tells when it refuses ({@link sayToolchainRefusal}). */
export type ToolchainGate = { reason: (tree: string, install?: string) => string | null; refused: (order: { causeKey: string; startFresh?: boolean; }, reason: string) => void; };

/** The claim a spawn makes before it has a pane, and the release for a spawn that fails after it. */
export type SpawnClaimer = { claim: (order: { causeKey: string, title?: string, replaces?: { branch: string }[] }, role: string, env: Record<string, string>) => ClaimedRow | { refusal: string }, release: (claimed: ClaimedRow, role: string, env: Record<string, string>) => string,
  /** The Haiku profile for the claimed row, or `null` for the ordinary one (a11ign/a11ign#4382). Absent on a claimer that does not tier. */
  tier?: (claimed: ClaimedRow) => TierProfile | null, };
