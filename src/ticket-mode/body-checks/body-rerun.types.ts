import type { CiJob, CiRun, PullFeedback } from "../../plugins/contracts/code-host.ts";
import type { BodyCheck, BodyChecks } from "./list.types.ts";

export type Asked = { names?: readonly string[]; jobs?: readonly CiJob[]; status?: CiRun["status"]; editedAt?: number | "never"; now?: number };

/** What {@link bodyRedOf} decides from: the list, the pull request's feedback, the run its failed checks are of, and the time (ms). */
export type BodyFacts = Readonly<{ list: BodyChecks; feedback: Pick<PullFeedback, "failures" | "failedAt" | "bodyEditedAt" | "fromFork">; run: CiRun; now: number }>;

/** A failed job of the run, with the body check it is. */
export type BodyJob = Readonly<{ job: CiJob; check: BodyCheck }>;

/** A body check whose job failed, and when that job ended (ms). */
export type EndedCheck = Readonly<{ check: BodyCheck; endedAt: number }>;

/** What the red checks of a head are, with the body `checks` that are to be named. */
export type BodyRed = Readonly<{ state: "other" }> | Readonly<{ state: "unedited" | "waiting" | "not-rerun"; checks: readonly BodyCheck[]; isFromFork?: true }>;
