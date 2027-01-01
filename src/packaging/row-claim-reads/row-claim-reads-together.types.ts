import type { GhCall } from "../../row-claim.types.ts";

/** What the fake `gh` answers: the row's body and labels, and the words that make a call fail. */
export type RowFakeOptions = { body?: string, labels?: { name: string }[], refuse?: string[] };

/** What a failed child process leaves behind: its exit status, its stdout and its stderr. */
export type FailedChild = { status?: number; stdout?: string; stderr?: string };

/** Puts stderr back as it was, once a test has captured it. */
export type StderrRestore = () => void;

/** What the code host is handed to ask together, as far as a stand-in reads it. */
export type BatchRequest = { calls: GhCall[] };

/** One batch the code host was asked: its calls, and how many calls were made alone before it. */
export type BatchNoted = { calls: GhCall[]; after: number };
