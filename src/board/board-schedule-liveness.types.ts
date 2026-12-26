/** The verdict of a liveness check: its exit code, the line that names it, and the detail under it. */
export type LivenessVerdict = { code: number; headline: string; detail: string; };

/** What the edition gap is measured from: the newest edition's day, the clock, and whether a summary was written for a day. */
export type EditionGapInput = { lastDay: string | null; now: Date; hasSummary: (day: string) => boolean; };

/** A day between the last edition and today, and whether a summary was written for it. */
export type MissedDay = { day: string; summary: boolean; };

/** One recorded run of a workflow, as far as the schedule check reads it: its trigger event, and its status and conclusion when GitHub gives them. */
export type WorkflowRunEvent = { event: string; status?: string; conclusion?: string | null; };

/** What the never-fired check reads: the recorded runs, when the workflow was registered, the clock and the grace period. */
export type ScheduleNeverFiredInput = {
  events: (string | WorkflowRunEvent)[] | null; createdAt: string | null; now: Date; graceHours?: number;
};

/** A recorded run's creation time, read to measure how long ago the previous run was. */
export type WorkflowRunStamp = { createdAt: string; };

/** A recorded run's creation time, which is absent when the lookup did not give one. */
export type RecentWorkflowRun = { createdAt?: string; };

/** What the missed-window check reads: the London dates of a workflow's scheduled runs, the day checked, the current London hour, and the hour a run is due by. */
export type MissedWindowInput = { runDays: string[] | null; today: string; londonHour: number; afterHour: number; };
