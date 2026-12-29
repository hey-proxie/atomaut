/** What the missed-window check reads: the London dates of a workflow's scheduled runs, the day checked, the current London hour, and the hour a run is due by. */
export type MissedWindowInput = { runDays: string[] | null; today: string; londonHour: number; afterHour: number; };
