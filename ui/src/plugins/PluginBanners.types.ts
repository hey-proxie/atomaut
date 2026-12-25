import type { Notice, SecretChecks } from "./use-changes.types.ts";
/** The props of the banner that says the instance cannot be reached: the instance's name and the retry. */
export type UnknownBannerProps = Readonly<{ instance: string; onRetry: () => void }>;

/** The props of a note of the plugins read: the sentence to show. */
export type HostNoteProps = Readonly<{ note: string }>;

/** The props of the banner for the last change: its outcome, whether a read is under way, and the read-again action. */
export type NoticeBannerProps = Readonly<{ notice: Notice | null; busy: boolean; onReadAgain: () => void }>;

/** The props of the banner for a change that was applied. */
export type AppliedNoticeProps = Readonly<{ notice: Extract<Notice, { kind: "applied" }> }>;

/** The props of the banner for a change that was refused. */
export type RefusedNoticeProps = Readonly<{ notice: Extract<Notice, { kind: "refused" }> }>;

/** The props of the banner for a change whose file changed since the page looked. */
export type ConflictNoticeProps = Readonly<{ busy: boolean; onReadAgain: () => void }>;

/** The props of the banner for a change that failed. */
export type FailedNoticeProps = Readonly<{ notice: Extract<Notice, { kind: "failed" }> }>;

/** The props of the words that say what a stored secret's check found. */
export type SecretCheckWordsProps = Readonly<{ checks: SecretChecks }>;
