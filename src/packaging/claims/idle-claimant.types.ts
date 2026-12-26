/** One pane of a listing of the org: its label and its status. */
export type AgentRow = { label: string; status: string };

/** The options of a holder's idle reading in the fixtures: its waits, its pull requests, the listing and when it went idle. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the fixture fills a left-out idleSince with 50 minutes ago, and idle-claimant.test.ts passes null for no memory yet
export type ReadingOptions = { waitKinds?: string[]; prs?: object[]; agents?: unknown; idleSince?: number | null };

/** The idle clock of a holder, in milliseconds. */
export type IdleClockReading = { idleMs: number };

/** A reading that names the wait fields it cleared. */
export type FieldsReading = { fields: string[] };

/** Why a released holder was released. */
export type ReleaseReason = { why: string };

/** The mark an idle reading leaves on a release: whether it was the idle reading's. */
export type IdleMark = { idle?: boolean };

/** A reading of a held holder: its kind, whether it went idle again, and how many nudges it has had. */
export type HeldReading = { kind: string; idleAgain?: boolean; count?: number };

/** A nudge reading: its kind, how many nudges went out and how many went unanswered. */
export type NudgeReading = { kind: string; count?: number; unanswered?: number };

/** A nudge reading with the idle time it was taken at. */
export type TimedNudgeReading = NudgeReading & { idleMs: number };

/** A release reading: its kind, why it released, how many nudges went unanswered and the clocks it carries. */
export type ReleaseReading = { kind: string; why: string; count: number; openPrs?: number[]; nudgedAt: number; idleSince: number };

/** A gate order that releases a holder: its prompt and what is released. */
export type ReleaseOrder = { prompt: string; release: Record<string, unknown> };

/** The options of a red pull request in the fixtures: its check rollup, and any other field merged over the pull request. */
export type RedPrOptions = { rollup?: object[] } & Record<string, unknown>;

/** A gate order as the gate tick returns it: its prompt, its cause and, for a release, why. */
export type GateTickOrder = { prompt: string; cause: string; release?: ReleaseReason };

/** An order that may carry a release, and a release is not a nudge. */
export type ReleasableOrder = { release?: unknown };

/** What a built holder reads back: the pull requests it owns and its wait kind. */
export type BuiltFacts = { ownPrs: unknown[]; waitKind: string };
