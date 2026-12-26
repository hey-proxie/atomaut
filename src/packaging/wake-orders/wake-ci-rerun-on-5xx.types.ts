/** One check run on a head: its name, its conclusion, and the link to its job. */
export type Check = { name: string; conclusion: string; details_url: string };
/** What a check run is built from: its name, the run and job numbers, and its conclusion (a failure by default). */
export type CheckSpec = { name: string; run: number; job: number; conclusion?: string };
/** Whether the rerun flag is on for a tick, and the array the classifier is recorded on when it is reached. */
export type TickOptions = { enabled: boolean; reached?: string[] };
/** The answers a fake `gh` gives: the failed job's log, the run's attempt, the head's check runs, and the call GitHub refuses. */
export type FakeGhAnswers = { log?: string; attempt?: number; checks?: Check[]; refuse?: string };
