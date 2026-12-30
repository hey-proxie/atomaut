import type { Depth } from "../../review/review-depth.types.ts";
import type { ReviewTrust } from "../../review/review-trust.ts";
import type { TierProfile } from "../../worker-profile.ts";
import type { ReviewerSearchHook } from "./refused-calls/search-hook.types.ts";
import type { ReviewRefusal } from "./review-tree/review-checkout.types.ts";

/** What the reviewer registry records about a started reviewer. `trust` is written ONLY for an OUTSIDE one (#1311), so an inside entry keeps
 * the bytes it always had; an entry with no `trust` is an inside reviewer, which is what every entry written before #1311 is.
 */
export type ReviewerEntry = { spawnedAt: number; trust?: ReviewTrust; };

/** The options a worker's spawn takes: its pane, and the optional profile override, tier and claimed tree. */
export type SpawnInvocationOptions = { pane: string; override?: { model?: string; effort?: string; }; tier?: TierProfile; claimedWorktree?: string; };

/** The environment options of a reviewer's pane: the inside reviewer's environment, the directory it opens in, and its private temporary base. */
export type PaneEnvironmentOptions = { env: Record<string, string> | undefined; cwd: string; nodeOptions?: string | undefined; tmpBase?: string; };

/** Reads the codex config's text, or `null` when it cannot be read. */
export type CodexConfigRead = () => string | null;

/** The profile a started worker takes: its kind, model and effort. */
export type InvocationProfile = { kind: string; model: string; effort: string; };

/** A started worker's invocation: its arguments and profile, or the refusal to start it. */
export type InvocationResult = ReviewRefusal | { args: string[]; profile: InvocationProfile; };

/** The order a reviewer's start is read from, with the review depth and model it may ask for. */
export type StartOrder = { cause?: string; reviewDepth?: Depth; model?: string; session: string; causeKey?: string; trust?: ReviewTrust; engine?: "claude"; hidden?: string; searchHook?: ReviewerSearchHook; memoryFolder?: string | undefined; };

/** The cause of an order a spawn is made for. */
export type CauseOrder = { cause: string; };

/** A workspace's agent, by its label and its herdr status. */
export type WorkspaceAgent = { label: string; status: string; };
