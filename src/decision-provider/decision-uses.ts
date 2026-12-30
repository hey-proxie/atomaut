/** The uses of the structured-decision provider that this tool knows. */

export const DECISION_USES = Object.freeze(["model-routing", "wake-triage", "ci-failure-class", "failure-class-match", "duplicate-row", "review-depth", "spec-review", "orders-verifiable"] as const);
export type DecisionUse = (typeof DECISION_USES)[number];
