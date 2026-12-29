// @ts-check

import type { RollupEntry } from "../../../ci/newest-check-run.types.ts";
import type { PullFeedback } from "../../../plugins/contracts/code-host.ts";

/** A review or comment of a described pull request, as GitHub reads it. */
export type Node = { author?: { login?: string }; state?: string; submittedAt?: string; createdAt?: string; commit?: { oid?: string }; body?: string; url?: string };

/** One check of a described pull request's rollup, as GitHub reads it: whether the branch requires it, its type and its run's address. */
export type CheckNode = RollupEntry & { __typename?: string; isRequired?: boolean };

/** A pull request as a fake code host describes it: its state, merge facts, feedback and checks. */
export type Described = { body?: string; reviewDecision?: PullFeedback["reviewDecision"]; state: string; headRefOid: string; mergeable: string; mergeStateStatus: string; baseRefName: string;
  files: { pageInfo: { hasNextPage: boolean }; nodes: { path: string }[] }; reviews: { nodes: Node[] }; comments: { nodes: Node[] };
  commits: { nodes: { commit: { statusCheckRollup: { contexts: { nodes: CheckNode[] } } } }[] } };
