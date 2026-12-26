import type { CodeHost } from "../../plugins/contracts/code-host.ts";

/** What is rerun: the addresses of failed jobs, at the head their runs are of. */
export type RerunAsk = Readonly<{ head: string; addresses: readonly string[] }>;

/** The sentence that says why a rerun would cancel a sibling, given the pull request's name. */
export type GoingWhy = (pull: string) => string;

/** What came of it: asked and taken; held for a run that is going (`why`, given the pull request's name); refused by the host, with its first line; or withdrawn by `canClaim`. */
export type RerunOutcome = Readonly<{ kind: "rerun" } | { kind: "withdrawn" } | { kind: "going"; why: GoingWhy } | { kind: "refused"; why: string }>;

/** The part of the code host a rerun reads and asks. */
export type RerunCodeHost = Pick<CodeHost, "runsInProgress" | "rerunFailedChecks">;

/** Whether the caller has what it must have on record: called once nothing is going, and false asks nothing. */
export type RerunClaim = () => boolean;
