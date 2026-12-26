import type { RequeueWhy } from "./run-log.types.ts";
import type { Entry } from "./queue-entries-and-outcomes.ts";

/**
 * The copy of atomaut a run was prepared with: the version folder its hooks and brief commands name (`toolRoot`, the real `<tool>/versions/<tag>` path) and that folder's
 * version (`toolVersion`). Recorded when a run or a round starts, so an update that moves `current` leaves it on the copy it began with, and the folder is kept until no live or parked run names it.
 */
export type ToolPin = Readonly<{ toolVersion?: string; toolRoot: string }>;

/** A conventions plugin's install as a run's session got it: its files' folder and the commit it was installed at, so `doctor` can say a refresh rewrote the folder under the run. */
export type PluginCopy = Readonly<{ plugin: string; path: string; commit: string | null }>;

/** Set on a run the board stopped and re-queued for a breaking update: when, and the release it waits for. Dropped when its round starts. */
export type StoppedForUpdate = Readonly<{ at: number; target: string }>;

/** A run that holds a version folder, by the name a person knows it by. */
export type HeldRun = Readonly<{ run: string; toolVersion: string | null; toolRoot: string }>;

/** A run `doctor` lists with the copy of atomaut it was started on. */
export type RunVersion = Readonly<{ key: string; toolVersion: string | null; toolRoot: string | null; pluginCopy: readonly PluginCopy[] }>;

/**
 * Why the board stopped a live run, and what the entry it queues again records of it: `record` is set on it, each field `drops` names goes with what its live agent held, and `session` is the Claude session its
 * agent had, when the pool learned it.
 */
export type Stop = Readonly<{ now: number; why: RequeueWhy; record: Partial<Entry>; drops?: readonly (keyof Entry)[]; session?: string }>;

/** A run requeued for an update: the target it is for, when, and the session it resumes, if any. */
export type UpdateRequeue = { target: string; now: number; session?: string };

/** A run that names a version folder, which its `toolRoot` gives. */
export type WithToolRoot = { toolRoot: string };
