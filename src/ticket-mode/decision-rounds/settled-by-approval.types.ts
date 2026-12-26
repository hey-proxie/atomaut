import type { standoffRun, trackerWith } from "../pool/standoff/pool-standoff-fixture.ts";

/** What each open pull request of a round is judged by: the run's ticket, the Decisions its reviewer is to have been briefed with, and when the run last ended. */
export type Judged = Readonly<{ key: string; decisions: string; records: readonly string[]; since: number }>;

/** A read of a ticket or of a pull request's reviews, which answers nothing when it finds nothing. */
export type ReadAttempt<Read> = () => Promise<Read | null>;

/** The run a settled-round test drives: a standoff run, as the fixture makes it. */
export type Run = Awaited<ReturnType<typeof standoffRun>>;

/** The run a settled-round test asks a decision of: a standoff run that also holds its tracker. */
export type AskedRun = Run & { tracker: ReturnType<typeof trackerWith> };

/** One read a queued round waits on: the ticket's `key`, `what` is read and of which `service`. */
export type RoundRead = Readonly<{ key: string; what: string; service?: "github" | "linear" }>;
