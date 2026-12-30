import type { Wait } from "../../holds/wait-condition.ts";
import type { RefFact } from "../../holds/wait-condition.types.ts";

/** A pull request that closes the target: `repo` is `owner/repo`. */
export type PullRequestRef = { number: number, repo: string };

/** What a hold on a row waits for, as the caller read it: the condition, and the target's state, labels and last change. */
export type HoldTarget = { wait: Wait, fact: RefFact };

/** The open pull requests that close a target, as a target's idle check is given them. */
export type OpenPullRequestsGiven = { openPullRequests: PullRequestRef[]; };
