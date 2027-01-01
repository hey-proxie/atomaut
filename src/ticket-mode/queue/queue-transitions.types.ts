import type { Wait } from "../wait-on/index.types.ts";
import type { Judged } from "../wait-on/wait-verdict.types.ts";
import type { Entry, PullRequest } from "./queue-entries-and-outcomes.ts";
import type { Background } from "./queue-entries-and-outcomes.types.ts";
import type { RunWorker } from "./steps/queue-run-detail.types.ts";

/** How a respond is taken: when, and the pull requests found on the host that the board did not know. */
export type RespondOptions = { now: number; foundOnHost?: readonly PullRequest[] };

/** When a run starts, the worker it starts on, if one is named, and whether it starts above the limit. */
export type StartingOptions = { now: number; worker?: RunWorker; aboveLimit?: true };

/** The wait a run is held for in its session, and the note it leaves. */
export type HoldOptions = { wait: string | undefined; note?: string };

/** The Decisions records a run keeps beside its plan, which a planned run keeps when it has them (HEY-406). */
export type BoardRecordsHolder = Pick<Entry, "boardRecords" | "findingsUnread">;

/** The workspace and terminal pane a running run was given. */
export type RunningPlace = { workspace: string; pane: string };

/** The status a run's agent reports, with its prompt, if any, and when. */
export type ObservedStatus = { status: string; held?: boolean; prompt?: string; now?: number };

/** What a run is waiting on, as its working note says it: a ticket, the items it waits for, or a time. */
export type WorkingWait = Readonly<{ waitingOn?: string; waits?: readonly Wait[]; until?: number }>;

/** The options of a working note: why the run works, when it was judged, and what it waits on, if anything. */
export type WorkingNoteOptions = { reason: string; at: number; now: number; wait?: WorkingWait };

/** A working note with the wait it has, which must be given. */
export type WorkingNoteWait = Readonly<{ reason: string; at: number; now: number; wait: WorkingWait }>;

/** How a run's status is watched: its status, the clock, how long it may stall, and what it is doing in the background. */
export type WatchOptions = { status: string; now: number; stallMs: number; background?: Background; judged: Judged | null };

/** A run's status as it is watched at a time, with what it does in the background and how it was judged. */
export type WatchedNow = Readonly<{ status: string; now: number; stallMs: number; background: Background; judged: Judged | null }>;

/** The time and the stall limit a watched run is judged by, with what it does in the background and how it was judged. */
export type WatchTiming = Readonly<{ now: number; stallMs: number; background: Background; judged: Judged | null }>;

/** A batch plan that is done: the repository it was for, the tickets it waits to merge, and when. */
export type BatchPlanOptions = { repo: string | null; waitMerged?: readonly string[]; now?: number };

/** When a plan is done, and whether it ran unattended. */
export type PlanDoneOptions = { unattended?: boolean; now?: number };

/** When a run is started past its overlap, and whether the tracker can remove a relation, which a refusal offers. */
export type StartAnywayOptions = Readonly<{ now: number; canUnlink: boolean }>;
