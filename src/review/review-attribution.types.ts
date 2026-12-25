/**
 * THE NAMING GRAMMAR OF A REPOSITORY'S KEY (ADR 0040, decision 2; #2618, child 3c of #69), IN THE ONE PLACE A SEAT IS BUILT. A pull request number is only unique WITHIN a repository, so once the tool serves a second one `reviewer-7` names two pull requests. A repository or tracker carries a KEY -- `[a-z0-9-]+`, never ending in `-<digits>`, and the EMPTY key belongs to the primary project's first repository and tracker -- and: - a NAME is `<role>-<n>` for the empty key (exactly today's) and `<role>-<key>-<n>` otherwise ({@link seatName}); - a LEDGER, MARKER or QUEUE key is the bare `<n>` for the empty key and `<key>#<n>` otherwise ({@link subjectRef}), so the primary project's wake ledger, its `VOIDED` markers and the handoff queue are read by this code with no conversion and by the old code unchanged, which is what makes a rollback a unit edit and not a state migration; - a person is told `#<n>` for the empty key and `<key>#<n>` otherwise ({@link subjectMention}). `undefined` is the empty key on purpose: a pull request or row that no reader tagged is the primary project's, so every fixture and caller written before the second repository existed keeps meaning what it meant.
 */
export type RepositoryKey = string | undefined;

/** A pull request or row in one repository, by its number. */
export type RepositorySubject = { repoKey?: RepositoryKey; number: number | string; };

/** A pull request or row that names its repository by key and by its repository name. */
export type RepositoryIdentitySubject = { repoKey?: RepositoryKey; repo?: string; };

/** The fields that name a pull request's repository in a record built from it: none for the primary project, otherwise the key and the repository. */
export type RepositoryIdentity = { repoKey?: string; repo?: string; };

/** A reviewer instance: its repository key (empty for the primary project), and its number. */
export type ReviewerInstance = { key: string; number: number; };

/** The inputs of the parity check of one review: its pull request, the review, and the commit statuses on the review's commit. */
export type ReviewParityInput = { prNumber: number | string; review: any; statuses: any[] | null | undefined; };

/** The inputs of the parity check of one commit: its pull request, and the commit statuses on it. */
export type CommitParityInput = { prNumber: number | string; statuses: any[] | null | undefined; };
