import type { Depth } from "../../review/review-depth.types.ts";
import type { ReviewTrust } from "../../review/review-trust.ts";
import type { TierProfile } from "../../worker-profile.ts";
import type { ReviewRefusal } from "./review-checkout.types.ts";
import type { ReviewerSearchHook } from "./search-hook.types.ts";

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

/** A reviewer's start order: its session, its cause and key, and whether its pull request is inside the org. */
export type ReviewerStartOrder = { session: string; cause?: string; causeKey?: string; trust?: ReviewTrust; };

/** The session and cause of an order, when it has a cause. */
export type SessionCauseOrder = { session: string; cause?: string; };

/** A reviewer instance's order: its session, and its cause and key when it carries them. */
export type ReviewerInstanceOrder = { session: string; cause?: string; causeKey?: string; };

/** A workspace's agent, by its label and its herdr status. */
export type WorkspaceAgent = { label: string; status: string; };

/** A workspace's agent, by its label, with its herdr status when one is known. */
export type LabelledWorkspaceAgent = { label: string; status?: string; };

/** The status of a workspace's agent, which is absent when none is detected. */
export type AgentStatusHolder = { status?: string; };

/** What a reviewer registry records about a reviewer that was started and has not ended. */
export type StartedReviewer = { spawnedAt: number; };

/** A reviewer's start: the session to start, or the refusal. */
export type ReviewerStartAnswer = ReviewRefusal | { session: string; };
