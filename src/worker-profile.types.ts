/** The product a worker is started under. The org runs three, and each spells its flags differently. */
export type ProfileKind = "claude" | "codex" | "opencode";

/** A cause's profile as the workers are started: the product, its model and effort, the reason, and the context window. */
export type TierProfile = { kind: ProfileKind; model: string; effort: string; why: string; autocompactWindow: number };

/** The window a route asks for, and the reason it is taken, for an ordinary Sonnet profile. */
export type OrdinaryTierInput = { autocompactWindow: number; why: string };

/** A row as the Haiku trial reads it: its number, its labels and its body. */
export type TierRow = { number: number; labels: readonly string[]; body: string };

/** The labels and body of a row, which are all that decide whether a lowering is refused. */
export type LabelledRow = { labels: readonly string[]; body: string };

/** Where the Haiku switch file is read from, and where the reason for an ordinary profile is said. */
export type HaikuTierOptions = { switchPath?: string; log?: (line: string) => void };

/** The Haiku switch as read: on, or off with the reason it is off. */
export type HaikuSwitchReading = { enabled: true } | { enabled: false; reason: string };

/** The text of the Haiku switch file, or the reason it could not be read. */
export type SwitchFileText = string | { enabled: false; reason: string };

/** The parsed Haiku switch file, whose `enabled` field may be missing or hold any value. */
export type SwitchFileJson = { enabled?: unknown } | null;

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
