/** Which calls the stub runner refuses: its first call, or every call whose first word is `head`. */
export type RefusalPlan = { first: boolean; head: string | null };
/** A batched call's answer, once it has been given its stdout. */
export type StdoutAnswer = { stdout: string };
/** What a fresh process was asked and what it said on its stderr. */
export type ImportedRun = { asked: number; said: string };
/** The state the runner of the read memo tests keeps: the calls it was asked, and which it refuses. */
export type SharedState = { asked: string[]; refusing: RefusalPlan };
