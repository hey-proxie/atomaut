/** A stop order for a run: its reason, the time, and the session it runs in. */
export type StopOrder = { reason: string; now: number; session?: string };
