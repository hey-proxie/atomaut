import type { RulesetNode } from "./listed-repositories.types.ts";

/** A repository written `owner/name`, in its two parts. */
export type RepositoryParts = { owner: string; name: string };

/** A read that may throw: what it returns, or the fallback that stands in for it. */
export type Attempt<T> = () => T;

/** A read that may reject: what its promise settles with, or the fallback that stands in for it. */
export type AsyncAttempt<T> = () => Promise<T>;

/** A repository as these queries answer it: each field is there when its query asked for it and GitHub could read it. */
export type RepositoryAnswer = {
  name?: unknown; autoMergeAllowed?: unknown; isPrivate?: unknown; isArchived?: unknown; bot?: unknown; headBot?: unknown; object?: unknown; rulesets?: { nodes?: RulesetNode[] };
  defaultBranchRef?: { name?: unknown };
};
