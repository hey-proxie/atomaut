import type { LogLine } from "./stale-rule-guard/checkout-copy.types.ts";
import type { GitRunner } from "./stale-rule-guard/git-comparison.types.ts";
import type { CompareWithMain } from "./stale-rule-guard/installed-copy.types.ts";

/** The options of the stale-rule check; every one is optional, and the defaults read this checkout. */
export type StaleRuleOptions = {
    repoRoot?: string; entry?: string; run?: GitRunner;
    files?: string[]; compare?: CompareWithMain; log?: LogLine;
};
