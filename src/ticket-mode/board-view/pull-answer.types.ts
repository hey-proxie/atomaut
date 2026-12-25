/**
 * How a pull request answers a `needs-human` run's question: a reviewer approved it at its head, its head moved on from the one the run ended at, or the requested changes the run stopped on were lifted without a push and
 * the pull requests merge (A11-258).
 */
export type PullAnswer = "approved" | "answered" | "cleared";
