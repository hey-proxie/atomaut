import type * as staleRuleGuardModule from "../../row-claim/stale-rule-guard.ts";

/** What the stale-rule guard is asked in these tests: the guard's own question, against an in-memory repository by its root. */
export type StaleRuleQuery = Parameters<typeof staleRuleGuardModule.staleRuleReason>[0] & { repoRoot: string };
