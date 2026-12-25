import type { Failure } from "../fixtures.types.ts";

/**
 * A run as the queue sends it: the board's functions read these fields.
 * The shell's stand-in holds only bare phases, so `runStatus`, `repoLabel`, the notes and the actions are the backend's own over these fields.
 */
export type RunFields = Readonly<Record<string, unknown>>;

/** The fields every run of the boards is built from: its ticket key and title, how long ago it started, and how it ended. */
export type RunBase = Readonly<{ key: string; title: string; startedAgo: number; tookMinutes?: number; repos?: readonly string[]; tokens?: Readonly<{ input: number; output: number }> }>;

/** A finished run's fields: its base, the pull requests it opened as a repository and a number, and when they merged after it finished. */
export type FinishedRunBase = RunBase & Readonly<{ prs?: readonly (readonly [string, number])[]; afterMerge?: number }> & RunFields;

/** The options of `queuedRun`: how long ago the run was queued, and the other fields of the run. */
export type QueuedRunOptions = RunFields & Readonly<{ queuedAgo?: number }>;

/** The options of `runsStand`: the queue's runs, whether it is paused, its workers, and what its instance answers. */
export type RunsStandOptions = Readonly<{ runs?: readonly RunFields[]; paused?: boolean; max?: number; queueFails?: Failure; terminal?: string | null; post?: (path: string, body: unknown) => unknown }>;

/** The options of `queueWith`: whether the queue is paused, its workers, the review line of each pull request, and the org's checks. */
export type QueueWithOptions = Readonly<{ paused?: boolean; max?: number; pulls?: Readonly<Record<string, string>>; org?: Readonly<{ open: number; stale: number }> }>;
