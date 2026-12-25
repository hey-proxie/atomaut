/**
 * The name a repository is now known by, as the code host reads it (contract 4.10, HEY-109).
 *
 * A MOVED REPOSITORY STILL ANSWERS ITS OLD NAME. GitHub redirects `repos/<old owner>/<old name>` to the repository's new place, and `gh api` follows the redirect, so asking about the name a clone's origin carries answers the name the repository
 * has now: the same name when nothing moved, another when it was transferred or renamed. A push to the old name is refused (A11-310, A11-586, A11-587, A11-588), and the board holds the repository's queued runs when the two differ
 * (`ticket-mode/repo-holds/transfer-check.ts`). Null is "could not ask": a refused or failed call, an answer that is no `owner/name`, and a repository GitHub does not know are all null, never "it has not moved".
 */
import type { AsyncGh } from "../index.types.ts";

/** An `owner/name` as GitHub spells it: both halves are non-empty and hold only the characters GitHub allows. */
const FULL_NAME = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;

/**
 * The `gh` arguments that read the repository's current full name, following GitHub's redirect for a moved one.
 *
 * @param repository the `owner/name` a clone's origin names
 */
export const repositoryNameArguments = (repository: string): string[] => ["api", `repos/${repository}`, "--jq", ".full_name"];

/**
 * THE `owner/name` GITHUB KNOWS `repository` BY NOW, or `null` for "could not ask". A name that is no `owner/name` is not asked about.
 *
 * @param repository the `owner/name` a clone's origin names
 * @param gh the plugin's `gh`
 */
export const currentRepositoryName = (repository: string, gh: AsyncGh): Promise<string | null> =>
  (FULL_NAME.test(repository) ? readName(repository, gh) : Promise.resolve(null));

/** The full name `printed` says, when it is one; null otherwise. */
const nameOf = (printed: string): string | null => {
  const name = printed.trim();
  return FULL_NAME.test(name) ? name : null;
};

/**
 * What `gh` prints for the repository's full name, when it is one; null when the call fails or prints something else.
 *
 * @param repository the `owner/name` a clone's origin names
 * @param gh the plugin's `gh`
 */
async function readName(repository: string, gh: AsyncGh): Promise<string | null> {
  try {
    return nameOf(await gh(repositoryNameArguments(repository)));
  } catch {
    return null;
  }
}
