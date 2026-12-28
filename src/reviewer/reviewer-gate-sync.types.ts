import type { SpawnSyncOptionsWithStringEncoding, SpawnSyncReturns } from "node:child_process";

import type { AppIdentity } from "../host/host-config.ts";
import type { Depth } from "../review/review-depth.types.ts";
import type { ReviewTrust } from "../review/review-trust.ts";
import type { LinkFs } from "../ticket-mode/reviewer-gate/index.types.ts";
import type { CheckoutDependencies } from "../ticket-mode/reviewer-gate/review-checkout.types.ts";
import type { TreeInstall } from "../ticket-mode/reviewer-gate/review-install.types.ts";
import type { ReviewerEntry } from "../ticket-mode/reviewer-gate/reviewer-invocation.types.ts";
import type { removalLine } from "../ticket-mode/reviewer-gate/reviewer-start-steps.ts";
import type { recordRemoval } from "../worktree/worktree-removal-log.ts";

/** The minter of a reviewer's token: given the tree, the reason the token is not there, or `null` when it is. */
export type TokenMinter = (tree: string) => string | null;

/** What the mint asks of `spawnSync` to run the minter: a test hands one that answers in its own process. */
export type MintSpawn = (file: string, commandArguments: string[], options: SpawnSyncOptionsWithStringEncoding) => Pick<SpawnSyncReturns<string>, "status" | "stderr" | "error">;

/** The options of `ensureReviewerToken`: the time the token's age is measured at, the minter script and how it is started. */
export type TokenOptions = { now?: number; script?: string; spawn?: MintSpawn; };

/** The inputs of minting a reviewer's token into a tree. */
export type TokenRequest = { tree: string; app: AppIdentity; now: number; script: string; spawn: MintSpawn; };

/** The inputs of minting a token into its token directory. */
export type MintRequest = { app: AppIdentity; dir: string; now: number; script: string; spawn: MintSpawn; };

/** The inputs of minting a token through a scratch folder, which is renamed over the token only when the mint succeeds. */
export type ScratchMintRequest = { app: AppIdentity; dir: string; scratch: string; script: string; spawn: MintSpawn; };

/** The inputs of removing a review checkout: the instance it belongs to, and its key. */
export type RemoveCheckoutInputs = { pr: number; session: string; key?: string; };

/** The git command a review checkout is changed with. */
export type GitCommand = NonNullable<CheckoutDependencies["git"]>;

/** The git runner, which runs a command and throws when it fails. */
export type GitRunner = (command: string, commandArguments: string[], options?: object) => string;

/** What removing a review checkout needs: its path, its instance and ref, the git and existence checks, and the removal log. */
export type RemoveFacts = {
  path: string; session: string; pr: number; key: string; git: GitCommand;
  exists: NonNullable<CheckoutDependencies["exists"]>; repoRoot: string; record: typeof recordRemoval;
};

/** The inputs of a logged removal: the tree and its instance, the git that removes it, and the log it is written to. */
export type LoggedRemoval = { path: string; session: string; git: GitCommand; repoRoot: string; record: typeof recordRemoval; };

/** The inputs of a `git worktree remove`: the tree, the repository it is a worktree of, and the git and log it runs with. */
export type TreeRemoval = { path: string; repoRoot: string; git: GitCommand; record: typeof recordRemoval; line: ReturnType<typeof removalLine>; };

/** A reviewer instance's delivery: the session it is for, and the text it is given. */
export type ReviewerDelivery = { session: string; prompt: string; };

/** The text a reviewer is given. */
export type PromptText = { prompt: string; };

/** A reviewer instance as its key and its pull request number name it. */
export type InstanceRef = { key: string; number: number; };

/** The inputs of preparing a review checkout: the pull request, the reviewer's session, and whether the pull request is inside the org. */
export type PrepareCheckoutInputs = { pr: number; session: string; trust?: ReviewTrust; };

/** A review checkout that is ready: its path, the head it is at, and a note when there is one. */
export type PreparedCheckout = { path: string; head: string; note?: string; };

/** Why a review checkout could not be made ready. */
export type RefusalOutcome = { refusal: string; };

/** The outcome of preparing a review checkout: ready, or refused with the reason. */
export type CheckoutOutcome = PreparedCheckout | RefusalOutcome;

/** What the checkout steps work on: the pull request, its tree, the repository the tree is a worktree of, the ref its head is fetched into, and the seams. */
export type CheckoutFacts = {
  pr: number; path: string; repoRoot: string; ref: string; trust: ReviewTrust;
  git: GitCommand; exists: NonNullable<CheckoutDependencies["exists"]>;
  linkDependencies: NonNullable<CheckoutDependencies["link"]>;
};

/** Where a session's tree comes from: its repository root, the ref a pull request's head is fetched into, and the dependency step. */
export type TreeSource = { repoRoot: string; ref: (pr: number) => string; linkDependencies: NonNullable<CheckoutDependencies["link"]>; };

/** The inputs of linking a keyed tree's dependencies from its repository's clone. */
export type KeyedLinkInputs = { path: string; repoRoot: string; fs?: LinkFs; install?: TreeInstall; };

/** The inputs of installing the packages a clone lacks into the tree. */
export type InstallIntoTreeInputs = { fs: LinkFs; path: string; repoRoot: string; declared: string[]; missing: string[]; install: TreeInstall; };

/** The outcome of running a tree's install: finished, or failed with the error it threw. */
export type TreeInstallOutcome = { failed: false; } | { failed: true; error: unknown; };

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
