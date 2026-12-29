import type { HeldPullLine } from "../pull-opening/held-pulls.types.ts";

/** A hold on purpose that is over: the ticket it was for, and the pull request's address. */
export type EndedPurpose = Readonly<{ key: string; url: string }>;

/** A hold a run asked for: its ticket's key, and the line of the run's file. */
export type AskedHold = Readonly<{ key: string; line: HeldPullLine }>;
