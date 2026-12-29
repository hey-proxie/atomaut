import type { MergeFlow } from "../../../src/plugins/contracts/code-host.types.ts";
import type { Gh } from "../index.types.ts";

/** A repository written `owner/name`, in its two parts. */
export type RepositoryParts = { owner: string; name: string };

/** A merge flow of a pull request's repository: whether it is private and holds the merge bot, and whether the pull request's head does. */
export type PullMergeBotFlow = Pick<MergeFlow, "private" | "mergeBot"> & { headBot?: boolean };

/** The head's answer to the merge bot's file: the object GitHub found there, if any. */
export type HeadBotReply = { headBot?: unknown };

/** A read that may throw: what it returns, or the fallback that stands in for it. */
export type Attempt<T> = () => T;

/** A read that may reject: what its promise settles with, or the fallback that stands in for it. */
export type AsyncAttempt<T> = () => Promise<T>;

/** A repository of a list, by its `owner/name` and its name's two parts, once it is known to be `owner/name`. */
export type NamedRepositoryKey = { repository: string };

/** A repository's merge flow as doctor's `merge flow` row reads it (A11-274): the contract's {@link MergeFlow}, and whether an active ruleset puts its default branch behind a merge queue (`mergeQueue`) and requires the `gate` check (`gateRequired`). */
export type RepositoryFlow = MergeFlow & Readonly<{ mergeQueue: boolean; gateRequired: boolean }>;

/** One repository an organisation lists: its `owner/name`, whether it is archived, and its flow, or null where the answer does not say it. */
export type ListedRepository = Readonly<{ repository: string; archived: boolean; flow: RepositoryFlow | null }>;

/** A repository's flow with whether it is archived, as a read by name gives it. */
export type ArchivedFlow = { archived: boolean; flow: RepositoryFlow };

/** The repositories that are `owner/name`, with their parts, and the answer of each of the repositories before any is read: null. */
export type AliasesOf<T> = { named: (NamedRepositoryKey & RepositoryParts)[]; none: Record<string, T | null> };

/** What reading an aliased answer is asked besides the repositories and their fields: the reader of one repository's answer and the `gh` runner. */
export type AliasedRead<T> = { read: (answer: unknown) => T | null; run: Gh };

/** What answering named repositories is asked besides them: every repository's null, the answer's `data` and the reader of one repository's answer. */
export type AnsweredBy<T> = { none: Record<string, T | null>; data: Record<string, unknown> | null; read: (answer: unknown) => T | null };

/** What one page of an organisation's listing says: the whole answer (`listed`), that GitHub finds no organisation by that login, that the listing cannot be read, or the repositories of this page and the cursor of the next. */
export type Page = "not an organisation" | null | Readonly<{ listed: readonly ListedRepository[]; after: string | undefined }>;

/** What a listing of an organisation is at a given point: each page's answer is told back to it as the next step. */
export type PageSteps = Generator<string, Listing, Record<string, unknown> | null>;

/** What a listing of an organisation comes to: its repositories, that it is no organisation, or null where it could not be read whole. */
export type Listing = readonly ListedRepository[] | "not an organisation" | null;

/** Where the listing stands after a page: finished with a {@link Listing}, or to go on after the cursor `after`. */
export type PageStep = Readonly<{ finished: Listing }> | Readonly<{ after: string | null }>;

/** What a test's stub `run` answers with its data: whether `gh` exits non-zero with the answer (as it does when GitHub could not read one repository). */
export type AnsweringOptions = { failing?: boolean };

/** What a test's listed repository is made with: whether it is archived, its ruleset's rule types, whether it requires `gate`, its enforcement, and its auto-merge and arm flags. */
export type ListedOptions = { archived?: boolean; rules?: string[]; gate?: boolean; enforcement?: string; autoMerge?: boolean; arm?: boolean };

/** One rule of a ruleset, as the rulesets selection answers it. */
export type RuleNode = { type?: unknown; parameters?: { requiredStatusChecks?: { context?: unknown }[] } };

/** One ruleset of a repository: how it is enforced, and its rules. */
export type RulesetNode = { enforcement?: unknown; rules?: { nodes?: RuleNode[] } };

/** A repository as these queries answer it: each field is there when its query asked for it and GitHub could read it. */
export type RepositoryAnswer = {
  name?: unknown; autoMergeAllowed?: unknown; isPrivate?: unknown; isArchived?: unknown; bot?: unknown; headBot?: unknown; object?: unknown; rulesets?: { nodes?: RulesetNode[] };
} & Partial<{ defaultBranchRef: { name?: unknown } | null }>;

/** An organisation as one page of its listing answers it. */
export type OrganisationAnswer = { repositories?: { nodes?: RepositoryAnswer[]; pageInfo?: { hasNextPage?: unknown; endCursor?: unknown } } };
