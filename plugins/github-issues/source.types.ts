import type { TicketSource } from "../../src/plugins/contracts/tracker.types.ts";
import type { Offering } from "../../src/plugins/has-features.types.ts";
import type { PickScope } from "../../src/ticket-mode/settings/index.types.ts";
import type { fakeGitHub } from "./fake-github.ts";
import type { Client, IssueJson, Repository } from "./index.types.ts";
import type { scopeOf } from "./source.ts";

/** The optional operations a repository's issues have as a tracker. */
type IssuesOperations = "addBlockers" | "assigned" | "attachPlan" | "blockers" | "claim" | "claims" | "comment" | "complete" | "detachPlan" | "download" | "me" | "moveToWorkingState" | "projectPage" | "projectSummaries" | "projects" | "pullStates" | "read" | "readComments" | "restoreState" | "search" | "stateTypes" | "texts" | "undoAutomaticCompletion" | "updateTicketText" | "viewer";

/** A repository's issues as a tracker. */
export type IssuesSource = Offering<TicketSource, IssuesOperations>;

/** The options of the GitHub Issues source: the repository, its prefix, the client and the scope of the tickets it lists. */
export type IssuesSourceOptions = Readonly<{ owner: string; repo: string; prefix: string; client: Client; pick: PickScope; readFile: (path: string) => string }>;

/** One event of an issue's timeline, as far as closing an issue is concerned. */
export type CloseEvent = Readonly<{ event: string; commit_id: string | null; actor: { type?: string } | null }>;

/** What a blocker's add needs: the repository's reads and writes, the issue that is blocked and the blockers already held. */
export type BlockerLink = Readonly<{ scope: Scope; issue: IssueJson; held: Set<number> }>;

/** A ticket's key and issue number, which a plan file is attached to. */
export type PlanTicket = Readonly<{ key: string; number: number }>;

/** The issues one search of the repository found. */
export type IssueSearchPage = { items: IssueJson[] };

/** Reads the issue number of a ticket key, or null for a key that is not this repository's. */
export type NumberFor = (key: string) => number | null;

/** Reads a value from an issue, now or once it is fetched. */
export type IssueReader<T> = (issue: IssueJson) => T | Promise<T>;

/** What the repository lookups are built with: the repository, its API base, the ticket numbers and the call. */
export type LookupInputs = { at: Repository; base: string; numberFor: NumberFor; call: Call };

/** Reads the login of the account the token belongs to. */
export type LoginReader = () => Promise<string>;

/** The answer of the user request, which names the account's login. */
export type UserAnswer = { login: string };

/** What the ticket reads are built with: the repository and the ticket numbers. */
export type TicketReadInputs = { at: Repository; numberFor: NumberFor };

/** One call the fake GitHub received, and whether it was made once only. */
export type CallAttempt = { once: boolean };

/** The optional operations the tests of the source call. */
type CalledOperations = "attachPlan" | "blockers" | "comment" | "complete" | "detachPlan" | "moveToWorkingState" | "pullStates" | "readComments" | "restoreState" | "search" | "texts" | "undoAutomaticCompletion";

/** The source a test reads, with the fake GitHub it talks to. */
export type SourceWithFake = { source: Offering<TicketSource, CalledOperations>; github: ReturnType<typeof fakeGitHub> };

/** The marker a missing ticket's error carries, which the board reads to say the ticket is gone. */
export type MissingTicketFailure = { ticketMissing?: unknown };

/** A milestone of the repository, as its list answers it. */
export type Milestone = Readonly<{ number: number; title: string; description: string | null }>;

/** What every operation shares: the repository, the options, and the reads and writes several of them make. */
export type Scope = ReturnType<typeof scopeOf>;

/** Makes one call to the GitHub API at `path`, with a JSON body when there is one. */
export type Call = <T>(method: string, path: string, body?: unknown) => Promise<T>;
