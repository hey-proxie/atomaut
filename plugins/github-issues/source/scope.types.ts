import type { IssueJson, Repository } from "../index.types.ts";
import type { scopeOf } from "./scope.ts";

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

/** A milestone of the repository, as its list answers it. */
export type Milestone = Readonly<{ number: number; title: string; description: string | null }>;

/** What every operation shares: the repository, the options, and the reads and writes several of them make. */
export type Scope = ReturnType<typeof scopeOf>;

/** Makes one call to the GitHub API at `path`, with a JSON body when there is one. */
export type Call = <T>(method: string, path: string, body?: unknown) => Promise<T>;
