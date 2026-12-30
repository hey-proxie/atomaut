import type { Outcome } from "../../queue/queue-entries-and-outcomes.ts";

/** A run's outcome that the board ends on a repository it names, as a `wrong-repo` outcome. */
export type WrongRepositoryOutcome = Extract<Outcome, { kind: "wrong-repo" }>;
