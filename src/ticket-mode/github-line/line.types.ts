import type { OpenPulls } from "../../plugins/contracts/code-host/ci.types.ts";

/** The line as last read whole: the jobs running and waiting, the longest wait, and the wait that is judged (the second longest), in ms. */
export type LineFigures = Readonly<{ running: number; waiting: number; longestMs: number; judgedMs: number }>;

/**
 * What the board keeps of one organisation: when it was last asked about, the last whole reading (`readAt`, `figures` and `openPulls`, absent before the first), whether the last asking failed, and whether its new tickets are held.
 */
export type OrganisationLine = Readonly<{ attemptedAt: number; readAt?: number; figures?: LineFigures; openPulls?: Readonly<Record<string, OpenPulls>>; isUnread?: true; isHolding?: true }>;

/** The state file: each organisation by its lower-cased name, the `owner/name` of each clone, and the threshold in minutes the holds were judged by. */
export type GithubLine = Readonly<{ organisations: Readonly<Record<string, OrganisationLine>>; repositories: Readonly<Record<string, string>>; minutes: number }>;

/** The two settings: `tickets.githubLineMinutes` and `tickets.openPullLimits`, its keys lower-cased. */
export type LineSettings = Readonly<{ minutes: number; limits: Readonly<Record<string, number>> }>;

/** The two settings as the `tickets` block and the board's settings name them. */
export type LineKeys = Readonly<{ githubLineMinutes?: number; openPullLimits?: Readonly<Record<string, number>> }>;

/** What a pool holds of the line: the last one kept, and the settings as the host file last said them. */
export type Held = { line?: GithubLine; settings?: LineSettings };

/** What one organisation is watched with: the clones' repositories, the threshold, and what was kept of it. */
export type Watching = Readonly<{ repositories: Readonly<Record<string, string>>; minutes: number; kept: OrganisationLine | undefined }>;

/** The words of a wait: in full, for the card, and in a few. */
export type WaitWords = Readonly<{ wait: string; brief: string }>;

/** What the samples of one organisation are labelled with. */
export type Labels = Readonly<{ host: string; organisation: string }>;
