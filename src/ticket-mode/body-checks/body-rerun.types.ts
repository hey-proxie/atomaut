import type { BodyCheck, BodyChecks } from "./list.types.ts";
import type { PullFeedback, CiJob, CiRun } from "../../plugins/contracts/code-host.ts";

// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the test passes `editedAt: null` for a pull request never edited, which `bodyRedOf` reads, and leaves it out for the default edit time.
export type Asked = { names?: readonly string[]; jobs?: readonly CiJob[]; status?: CiRun["status"]; editedAt?: number | null; now?: number };

/** What {@link bodyRedOf} decides from: the list, the pull request's feedback, the run its failed checks are of, and the time (ms). */
export type BodyFacts = Readonly<{ list: BodyChecks; feedback: Pick<PullFeedback, "failures" | "failedAt" | "bodyEditedAt" | "fromFork">; run: CiRun; now: number }>;

/** A failed job of the run, with the body check it is. */
export type BodyJob = Readonly<{ job: CiJob; check: BodyCheck }>;

/** What the red checks of a head are, with the body `checks` that are to be named. */
export type BodyRed = Readonly<{ state: "other" }> | Readonly<{ state: "unedited" | "waiting" | "not-rerun"; checks: readonly BodyCheck[]; isFromFork?: true }>;
