import type { PullFeedback } from "../../../../plugins/contracts/code-host.ts";
import type { Entry } from "../../../queue/queue-entries-and-outcomes.ts";
import type { PullTrouble } from "../../../wait-on/wait-pulls.types.ts";
import type { PoolContext } from "../../pool-context.ts";

/** A pull request a run watches, and whether its review is the wait's own. */
export type WatchedPull = { reviewIsTheWait: boolean };

/** What a pull request's feedback is read for: the pool, the run, the pull request and the account the worker writes as. */
export type FeedbackReadGiven = { context: PoolContext; entry: Entry; url: string; self: string };

/** A pull request and the account the worker writes as. */
export type PullAccount = Readonly<{ url: string; self: string }>;

/** The troubles found so far in one pass: the pull requests found, the unread ones and their feedback. */
export type PullReads = { found: Map<string, PullTrouble>; unread: Set<string>; reads: Map<string, PullFeedback> };

/** One pull request read in a pass: its address, the feedback read and the trouble it has, if any. */
export type PullRead = { url: string; read: PullFeedback | null; trouble: PullTrouble | null };
