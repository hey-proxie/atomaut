import type { Severity } from "./drain-order.types.ts";

/** What a finding waits on: the pull request at `after` to be merged, or to be in the installed release. */
export type Step = Readonly<{ after: string; needs: "merged" | "installed" }>;

/** One finding as the board files it. */
export type Finding = Readonly<{ title: string; description: string; existing: string | null; escalation: string | null; severity?: Severity; step?: Step; repository?: string }>;

/** What a read of one run's file found: its findings, a line for each thing it had to skip or drop, and `unread` when there is a file that could not be read at all. */
export type FoundRead = Readonly<{ findings: readonly Finding[]; skipped: readonly string[]; unread?: true }>;

/** What a read of a run's file is: its text, or the line that says why it is skipped. */
export type RunFileRead = Readonly<{ text: string }> | Readonly<{ skip: string }>;

/** Why a file could not be read: the error's code, or its name when it has none. */
export type Unreadable = Readonly<{ unreadable: string }>;

/** One entry of the file as read: the finding, or null when it was dropped, and a line for each thing in it that was not read. */
export type EntryRead = Readonly<{ finding: Finding | null; skips: readonly string[] }>;

/** An error that may carry a `code`, as the file system's errors do. */
export type CodedError = { code?: unknown };

/** The fields of a mark entry that were read, and the ones that were not. */
export type MarksRead = Readonly<{ read: Pick<Finding, "severity" | "step" | "repository">; unread: readonly string[] }>;
