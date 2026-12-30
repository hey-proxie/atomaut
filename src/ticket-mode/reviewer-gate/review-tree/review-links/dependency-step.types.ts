import type { LinkResult } from "../../index.types.ts";

/** Which of the two dependency steps a review tree takes: `hybrid` is {@link linkReviewDependencies}, and `keyed` is `linkKeyedDependenciesAsync` in `reviewer-start-async/tree-dependencies.ts`. */
export type DependencyStep = "hybrid" | "keyed";

/** What `keyedPlan` finds: the answer when the manifest cannot be read, else the names the tree declares and those the clone lacks. */
export type KeyedPlan = { answer: LinkResult | null; } | { names: string[]; missing: string[]; modules: string; };
