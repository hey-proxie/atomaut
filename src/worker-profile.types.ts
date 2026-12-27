/** The product a worker is started under. The org runs three, and each spells its flags differently. */
export type ProfileKind = "claude" | "codex" | "opencode";

/** A cause's profile as the workers are started: the product, its model and effort, the reason, and the context window. */
export type TierProfile = { kind: ProfileKind; model: string; effort: string; why: string; autocompactWindow: number };

/** An operator's override of a cause's model and effort. Both fields are optional. */
export type ProfileOverride = { model?: string; effort?: string };

/** A cause's own profile, as declared in the cause table. */
export type ProfileEntry = { kind: ProfileKind; model: string; effort: string; why: string };

/** A profile with its override applied, ready to be launched. */
export type ResolvedProfile = { kind: ProfileKind; model: string; effort: string; why: string };

/** Why a profile cannot be launched. */
export type ProfileRefusal = { refusal: string };

/** The fields of a profile that decide the arguments an agent is started with. */
export type AgentProfile = { kind: string; model: string; effort: string; autocompactWindow?: number };

/** The turn and dollar ceilings a headless worker is started under. Both are required. */
export type HeadlessCaps = { maxTurns: number, maxBudgetUsd: number };

/** What a spawn hands an agent's arguments beside the profile: the headless caps, and the claimed tree of an engineer. */
export type AgentLaunch = { headless?: HeadlessCaps; claimedWorktree?: string };
