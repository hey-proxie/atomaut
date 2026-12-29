/** Code host contract: the repositories a person picks from at onboard. */

/** An account or organisation whose repositories a person can pick (contract 1.14). The signed-in account is `kind: "account"`. */
export type RepositoryOwner = Readonly<{ login: string; kind: "account" | "organisation" }>;

/** A repository on the code host (contract 1.14): its name, which is the clone's name in the host file, and `owner/name`. */
export type HostRepository = Readonly<{ name: string; fullName: string }>;

/** What `listRepositories` answers: the repositories, when a rate limit lets them be asked for again (ISO 8601, UTC), or why they could not be listed. */
export type RepositoryListing = readonly HostRepository[] | Readonly<{ rateLimitedUntil: string }> | Readonly<{ unreadable: string }>;

/**
 * The repositories a person can pick at onboard (contract 1.14). Every operation is synchronous and acts as the person who runs onboard: their own login, with no role environment, as `repoViewArgs` and `repoCloneArgs` do, except `listRepositories`, which says whose it is.
 * A read answers `null` for "could not ask", never for "there is none".
 */
export interface CodeHostRepositories {
  /** The signed-in account first, then the organisations it belongs to, by login. Null: could not ask. */
  readOwners(): readonly RepositoryOwner[] | null;
  /**
   * The owner's repositories the account can reach, archived ones left out, by name. Null: could not ask, or a list cut off at its limit.
   * @param owner the account or organisation whose repositories are listed
   */
  readRepositories(owner: RepositoryOwner): readonly HostRepository[] | null;
  /**
   * {@link CodeHostRepositories.readRepositories} answering a promise (contract 2.2), OPTIONAL: the board's clone sweep lists the organisation's repositories with it, so the board thread's loop is not held for the second `gh repo list` takes. A host without it is
   * read through the synchronous one.
   * @param owner the account or organisation whose repositories are listed
   */
  readRepositoriesAsync?(owner: RepositoryOwner): Promise<readonly HostRepository[] | null>;
  /**
   * {@link CodeHostRepositories.readRepositories} saying why it could not list (contract 5.7), OPTIONAL: the doctor reads the organisation with it, so its row says when to ask again. It may run as another account
   * than `readRepositories` does: the one the board works as.
   * @param owner the account or organisation whose repositories are listed
   */
  listRepositories?(owner: RepositoryOwner): RepositoryListing;
  /**
   * The repository a git remote URL names on this host, or null for another host's URL. Pure: it reads nothing.
   * @param url the git remote's URL
   */
  repositoryOfRemote(url: string): HostRepository | null;
  /**
   * The command {@link CodeHostRepositories.cloneRepository} runs, as a person would type it, for onboard to show before it runs.
   * @param fullName the repository's `owner/name`
   * @param path the directory it is cloned to
   */
  cloneCommand(fullName: string, path: string): string;
  /** Clones `fullName` to `path` as the signed-in account. Answers null once cloned, else the host's own first line of why not. */
  cloneRepository(fullName: string, path: string): string | null;
}
