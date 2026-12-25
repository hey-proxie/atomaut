import type { RedWorkflow } from "./state.types.ts";

/** What a request is built from: the `team` it is filed in, the `repository`, the workflow's file `path` and what is known of it (`red`). */
export type ScheduledFixFacts = Readonly<{ team: string; repository: string; path: string; red: RedWorkflow }>;

/** The options of the board that a fix-request test builds: whether `tickets.fixRedMain` is on. */
export type FixRequestBoardSetup = { fixRedMain: boolean };
