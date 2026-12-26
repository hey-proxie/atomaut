import type { CommandRunner, LiveAgent, RunProfile } from "./index.types.ts";
import type { ClaimedRow } from "../ticket-mode/seat-prompt/delivered-text.types.ts";
import type { TierProfile } from "../worker-profile.ts";
import type { ClaimRefused, SpawnClaimer, ToolchainGate } from "./pull-request-spawn-orders/spawn-seams.types.ts";

/** The seams and the agents and roles the spawn runs through: `agents` and `roster` are required, the rest default as in production. */
export type SpawnWorkerOptions = {
  agents: LiveAgent[]; roster: string[];
  run?: CommandRunner; env?: Record<string, string>; drained?: readonly string[]; isFile?: (path: string) => boolean;
  claimable?: (order: CausedFreshOrder) => string | null; claimer?: SpawnClaimer;
  memory?: () => string | null; claimRefused?: ClaimRefused; toolchain?: ToolchainGate;
};

/** Everything the post-claim spawn needs beyond the order: the roster role, the pane's environment, the claim, and the seams it runs through. */
export type AfterClaim = { role: string; env: Record<string, string>; claimed: ClaimedRow | undefined; run: CommandRunner; claimer?: SpawnClaimer; toolchain?: ToolchainGate; };

/** An order that names the session and cause it is about, and the row it is for. */
export type OwnRowOrder = { session: string; causeKey: string; cause?: string; };

/** A pilot's order: the session, and the cause it is sent for. */
export type PilotOrder = { session: string; cause?: string; causeKey?: string; };

/** An order that may start a fresh session, as a spawn reads it. */
export type FreshOrder = { session: string; cause?: string; startFresh?: boolean; };

/** An order that may start fresh, as a claim reads it: its cause key, and whether it starts fresh. */
export type CausedFreshOrder = { causeKey: string; startFresh?: boolean; };

/** The order a worker is spawned for: the session, the cause, the title, the rows it replaces, and whether it starts fresh. */
export type SpawnWorkerOrder = {
  session: string; causeKey: string; cause?: string; title?: string; replaces?: { branch: string; }[]; as?: string; startFresh?: boolean;
};

/** A worker that was started: its label, its workspace, the profile it runs under and the row it claimed. */
export type StartedWorker = { label: string; workspace: string; profile: RunProfile; claimed?: ClaimedRow; };

/** A role the spawn may take, or the refusal it ended with. */
export type RoleOutcome = { role: string; };

/** A pane a worker starts in: the pane's name and the workspace it is in. */
export type PaneRef = { pane: string; workspace: string; };

/** The invocation a worker is started with: its cause, and the tier profile it runs under. */
export type InvocationSeam = { cause: string; tier: TierProfile | null; };

/** The holds a spawn asks before it starts: the memory floor, and the claim's check. */
export type WhyNoSpawnOptions = { memory?: () => string | null; claimable?: (order: CausedFreshOrder) => string | null; };
