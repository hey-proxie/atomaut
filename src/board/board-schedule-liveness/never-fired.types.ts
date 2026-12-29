/** One recorded run of a workflow, as far as the schedule check reads it: its trigger event, and its status and conclusion when GitHub gives them. */
export type WorkflowRunEvent = { event?: string; status?: string; conclusion?: string; };

/** What the never-fired check reads: the recorded runs, when the workflow was registered, the clock and the grace period. */
export type ScheduleNeverFiredInput = {
  events: (string | WorkflowRunEvent)[] | null; createdAt: string | null; now: Date; graceHours?: number;
};
