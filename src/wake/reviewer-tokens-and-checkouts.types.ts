import type { CommandRunner, RunProfile } from "./index.types.ts";
import type { Depth } from "../review/review-depth.ts";
import type { ReviewTrust } from "../review/review-trust.ts";
import type { ReviewerEntry } from "../ticket-mode/reviewer-gate/reviewer-invocation.ts";

import type { CheckoutDeps as CheckoutDependencies } from "../ticket-mode/reviewer-gate/review-checkout.ts";
/** `codexConfig` reads the reviewer's codex config, a seam so a test can hold either answer */
export type ReviewerDependencies = {run: CommandRunner, reviewerEnv?: Record<string, string>, reviewerToken?: (tree: string) => string | null, checkout?: CheckoutDependencies, registry?: () => Record<string, ReviewerEntry>, registerReviewer?: (session: string, trust?: ReviewTrust) => void, memory?: () => string | null, codexConfig?: () => string | null, startHold?: () => string | null};

/** The options of refreshing the live reviewers' tokens: the minting seam, and the seams of the checkout tree and its existence. */
export type TokenRefreshOptions = { mint: (tree: string) => string | null; seams?: { tree?: (label: string) => string, exists?: (path: string) => boolean }; };

/** The input of a token refresh that failed: the seat, its registry entry, the minting seam and the checkout tree and its existence. */
export type TokenRefreshFailureInput = {
  label: string; registry: Record<string, ReviewerEntry>; mint: (tree: string) => string | null;
  tree: (label: string) => string; exists: (path: string) => boolean;
};

/** An order that may name the cause it is for, and the key that cause is kept under. */
export type OptionalCauseOrder = { causeKey?: string; };

/** A reviewer's order: the session, its cause and key, its prompt, the review depth and the trust it runs under. */
export type ReviewerOrder = { session: string; cause?: string; causeKey?: string; prompt: string; reviewDepth?: Depth; trust?: ReviewTrust; };

/** A reviewer's target: the seat it takes, the profile it runs under, and the order it is given. */
export type ReviewerTarget = { label: string; profile?: RunProfile; reviewer: true; order: { prompt: string; }; workspace?: string; };

/** A reviewer's order that the trust and the cause may refuse before routing. */
export type ReviewerRefusalOrder = { session: string; trust?: ReviewTrust; causeKey?: string; };

/** A session and the trust it runs under. */
export type TrustedSession = { session: string; trust?: ReviewTrust; };

/** An order's prompt, with the session it goes to and the trust it runs under. */
export type TrustedPrompt = { prompt: string; session: string; trust?: ReviewTrust; };

/** A review checkout: its path, the head it is at, and a note on it when there is one. */
export type ReviewCheckout = { path: string; head: string; note?: string; };

/** An order's prompt, with the session it goes to. */
export type PromptedSession = { prompt: string; session: string; };

/** The files a reviewer's state is kept in: the registry, the endings and the absences. */
export type ReviewerPaths = { registry: string; endings: string; absences: string; };

/** The registry file a reviewer is registered in. */
export type RegistryPath = { registry: string; };

/** The options of registering a reviewer: the clock and the trust it runs under. */
export type RegisterOptions = { now?: number; trust?: ReviewTrust; };
