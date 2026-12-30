import type { TicketSource } from "../../src/plugins/contracts/tracker.types.ts";
import type { Offering } from "../../src/plugins/has-features.types.ts";
import type { PickScope } from "../../src/ticket-mode/settings/index.types.ts";
import type { fakeGitHub } from "./fake-github.ts";
import type { Client } from "./index.types.ts";

/** The optional operations a repository's issues have as a tracker. */
type IssuesOperations = "addBlockers" | "assigned" | "attachPlan" | "blockers" | "claim" | "claims" | "comment" | "complete" | "detachPlan" | "download" | "me" | "moveToWorkingState" | "projectPage" | "projectSummaries" | "projects" | "pullStates" | "read" | "readComments" | "restoreState" | "search" | "stateTypes" | "texts" | "undoAutomaticCompletion" | "updateTicketText" | "viewer";

/** A repository's issues as a tracker. */
export type IssuesSource = Offering<TicketSource, IssuesOperations>;

/** The options of the GitHub Issues source: the repository, its prefix, the client and the scope of the tickets it lists. */
export type IssuesSourceOptions = Readonly<{ owner: string; repo: string; prefix: string; client: Client; pick: PickScope; readFile: (path: string) => string }>;

/** One call the fake GitHub received, and whether it was made once only. */
export type CallAttempt = { once: boolean };

/** The optional operations the tests of the source call. */
type CalledOperations = "attachPlan" | "blockers" | "comment" | "complete" | "detachPlan" | "moveToWorkingState" | "pullStates" | "readComments" | "restoreState" | "search" | "texts" | "undoAutomaticCompletion";

/** The source a test reads, with the fake GitHub it talks to. */
export type SourceWithFake = { source: Offering<TicketSource, CalledOperations>; github: ReturnType<typeof fakeGitHub> };

/** The marker a missing ticket's error carries, which the board reads to say the ticket is gone. */
export type MissingTicketFailure = { ticketMissing?: unknown };
