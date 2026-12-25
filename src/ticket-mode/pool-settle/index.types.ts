import type { Outcome } from "../queue/queue-entries-and-outcomes.ts";

/** A worker's outcome that came with a proposed edit to its ticket's text: the kinds of outcome an edit can come with. */
export type EditOutcome = Extract<Outcome, { kind: "checked" | "done" | "needs-human" }>;
