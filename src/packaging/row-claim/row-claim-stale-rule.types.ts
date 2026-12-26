/** What the stale-rule guard is asked in these tests: the guard's own question, against an in-memory repository by its root. */
export type StaleRuleQuery = Parameters<typeof import("../../row-claim/stale-rule-guard.ts").staleRuleReason>[0] & { repoRoot: string };
