import type { Depth } from "../../review/review-depth.types.ts";
import type { ReviewTrust } from "../../review/review-trust.ts";
import type { ReviewerEntry } from "../../ticket-mode/reviewer-gate/reviewer-invocation.types.ts";
import type { TokenMinter } from "../reviewer-gate-sync.types.ts";
import type { RefusalOutcome } from "./checkout-steps.types.ts";

/** The order a reviewer instance is started for: its session, cause, cause key, depth and trust. */
export type SpawnOrder = { session: string; cause?: string; causeKey?: string; reviewDepth?: Depth; trust?: ReviewTrust; };

/** A seat on the board: its label and its live status. */
export type AgentSeat = { label: string; status: string; };

/** A command run in herdr: its arguments, answered with what it printed. */
export type RunCommand = (commandArguments: string[]) => string;

/** The codex config reader, which answers the config's text or `null` when there is none. */
export type CodexConfigReader = () => string | null;

/** The options of starting a reviewer: how herdr runs, the variables laid over the environment, the checkout, and the seams. */
export type SpawnReviewerOptions = {
  run?: RunCommand; env?: Record<string, string>; cwd: string; tmpBase?: string;
  registry?: Record<string, ReviewerEntry>; codexConfig?: CodexConfigReader; token?: TokenMinter;
};

/** The profile a reviewer is started with: its kind, model and effort. */
export type SpawnProfile = { kind: string; model: string; effort: string; };

/** The outcome of starting a reviewer: its label, workspace and profile, or the refusal that stopped it. */
export type SpawnOutcome = RefusalOutcome | { label: string; workspace: string; profile: SpawnProfile; };

/** The inputs of minting a token for an order, which an outside reviewer never gets. */
export type MintForOrderInputs = { trust?: ReviewTrust; token?: TokenMinter; cwd: string; };

/** The inputs of opening a reviewer's pane and starting it. */
export type OpenAndStartInputs = {
  order: SpawnOrder; session: string; run: RunCommand; env?: Record<string, string>; cwd: string;
  tmpBase?: string; codexConfig?: CodexConfigReader;
};

/** The inputs of starting a reviewer in its pane. */
export type StartInPaneInputs = {
  order: SpawnOrder; run: RunCommand; codexConfig?: CodexConfigReader;
  session: string; paneId: string; workspace: string;
};

/** The inputs of running the start of a reviewer's codex. */
export type RunInvocationInputs = { run: RunCommand; args: string[]; session: string; codexConfig?: CodexConfigReader; workspace: string; };
