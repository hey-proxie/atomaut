/** Code host contract: reaching a repository. */

import type { RepositoryPathRead } from "../code-host-repository-path.types.ts";

/** What `readRepositoryName` answers: the name, or when a rate limit lets it be asked for again (ISO 8601, UTC). Any other "could not ask" is `null`. */
export type CurrentName = string | Readonly<{ rateLimitedUntil: string }>;

/** What `readArchiveState` answers: whether the repository is archived, and how many pull requests are open in it. */
export type ArchiveState = Readonly<{ archived: boolean; openPulls: number }>;

/** Reaching a repository: the commands that view and clone it, the account that acts, its name, its paths and whether it can be pushed to. */
export interface CodeHostRepositoryAccess {
  /** The arguments that ask the host whether the account it acts as can read `repository` (contract 1.7: onboard and the conventions install run them as the person's own login). Not row mode's: every code host has them. */
  repoViewArgs(repository: string): string[];
  /** The arguments that clone `remote` to `path` (contract 1.7; see {@link CodeHostRepositoryAccess.repoViewArgs}). */
  repoCloneArgs(remote: string, path: string): string[];
  /** The login of the account this host acts as, which is the board's workers' own, or null when it cannot be read. */
  readOwnLogin(): Promise<string | null>;
  /**
   * The name (`owner/name`) the host now knows `repository` (`owner/name`) by, following a move or a rename, or null for "could not ask": a repository the host cannot read, a refused call and an answer it cannot read are all null, never "it has not
   * moved". The board compares it with the origin of a clone (HEY-109): an answer that differs from the origin's name is a repository that has been transferred, and the board holds its queued runs, since a push to the old name is refused. A host
   * without it is read as one that cannot be asked, and the board then notices no transfer (contract 4.10).
   */
  currentRepositoryName?(repository: string): Promise<string | null>;
  /**
   * {@link CodeHostRepositoryAccess.currentRepositoryName} saying when a rate limit stopped it (contract 5.7), OPTIONAL: the doctor reads a name with it, so its row says when to ask again. It may run as another account than
   * `currentRepositoryName` does: the one the board works as.
   * @param repository the `owner/name` asked about
   */
  readRepositoryName?(repository: string): Promise<CurrentName | null>;
  /**
   * Whether the board's workers can push to `repository` (`owner/name`, as {@link currentRepositoryName} answers it), asked `from` a checkout on this host (`from.checkout`), whose `origin` says the form of the address: true, false for a refusal that
   * was positive, or null for "could not ask". Null is never "no". It creates nothing. The board holds a repository answered false (HEY-392). A host without it is read as one that cannot be asked (contract 5.4).
   */
  canPushTo?(repository: string, from: Readonly<{ checkout: string; origin: string }>): Promise<boolean | null>;
  /**
   * Whether `repository` (`owner/name`) is archived, and how many pull requests are open in it, or null for "could not ask" (contract 5.23). An archived repository refuses every push, so the board asks only after `canPushTo` answered false,
   * and says "archived" rather than "no push access". A host without it is read as one that cannot be asked.
   * @param repository the `owner/name` asked about
   */
  readArchiveState?(repository: string): Promise<ArchiveState | null>;
  /**
   * One path of `repository` (`owner/name`) read at `ref`, or at the host's default branch when `ref` is undefined (contract 4.5): a file's text, a directory's listing, a file named but not answered (binary, or over the contract's
   * 10 MiB), or `missing` when the host says there is no such repository, path or ref. `path` is empty for the root. Null for "could not ask": a refused read, and an answer it cannot read; null is never "there is no such path".
   * A host without it is read as one that cannot be asked.
   */
  readRepoPath?(repository: string, path: string, ref?: string): Promise<RepositoryPathRead | null>;
}
