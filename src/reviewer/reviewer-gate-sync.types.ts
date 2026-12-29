import type { SpawnSyncOptionsWithStringEncoding, SpawnSyncReturns } from "node:child_process";

import type { AppIdentity } from "../host/host-config.ts";
import type { ReviewTrust } from "../review/review-trust.ts";
import type { LinkFs } from "../ticket-mode/reviewer-gate/index.types.ts";
import type { CheckoutDependencies } from "../ticket-mode/reviewer-gate/review-checkout.types.ts";
import type { TreeInstall } from "../ticket-mode/reviewer-gate/review-install.types.ts";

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

/** The git runner, which runs a command and throws when it fails. */
export type GitRunner = (command: string, commandArguments: string[], options?: object) => string;

/** A reviewer instance's delivery: the session it is for, and the text it is given. */
export type ReviewerDelivery = { session: string; prompt: string; };

/** The text a reviewer is given. */
export type PromptText = { prompt: string; };

/** A reviewer instance as its key and its pull request number name it. */
export type InstanceRef = { key: string; number: number; };

/** The inputs of preparing a review checkout: the pull request, the reviewer's session, and whether the pull request is inside the org. */
export type PrepareCheckoutInputs = { pr: number; session: string; trust?: ReviewTrust; };

/** Where a session's tree comes from: its repository root, the ref a pull request's head is fetched into, and the dependency step. */
export type TreeSource = { repoRoot: string; ref: (pr: number) => string; linkDependencies: NonNullable<CheckoutDependencies["link"]>; };

/** The inputs of linking a keyed tree's dependencies from its repository's clone. */
export type KeyedLinkInputs = { path: string; repoRoot: string; fs?: LinkFs; install?: TreeInstall; };
