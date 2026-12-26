// @ts-check

import type { PullFeedback } from "../../../plugins/contracts/code-host.ts";

/** A review or comment of a described pull request, as GitHub reads it. */
export type Node = { author?: { login?: string } | null; state?: string; submittedAt?: string; createdAt?: string; commit?: { oid?: string }; body?: string; url?: string };

/** A pull request as a fake code host describes it: its state, merge facts, feedback and checks. */
export type Described = { body?: string; reviewDecision?: PullFeedback["reviewDecision"]; state: string; headRefOid: string; mergeable: string; mergeStateStatus: string; baseRefName: string;
  files: { pageInfo: { hasNextPage: boolean }; nodes: { path: string }[] }; reviews: { nodes: Node[] }; comments: { nodes: Node[] };
  commits: { nodes: { commit: { statusCheckRollup: { contexts: { nodes: Record<string, any>[] } } } }[] } };
