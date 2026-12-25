import type { NamingPull } from "../../../src/plugins/contracts/code-host.ts";
import type { AsyncGh, Gh } from "../index.types.ts";

/** The most one search returns. A list AT this length may be cut short, so it is no reading (`null`). */
export const TICKET_PULLS_LIMIT = 100;

/** The fields asked of `gh search prs`. */
export const TICKET_PULLS_FIELDS = "url,repository,state,body,title";

const STATES: readonly string[] = ["open", "merged", "closed"];

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The repository, state and title of a search result, as the search gives them. */
type SearchedPull = { repo: unknown; state: unknown; title: unknown };

/**
 * Whether a search result has the address, repository, state and title the contract's pull request is read from.
 *
 * @param url the pull request's address
 * @param options the search result's repository, state and title, each named below
 * @param options.repo the repository as `owner/name`
 * @param options.state the pull request's state: open, merged or closed
 * @param options.title the pull request's title
 */
const isReadable = (url: unknown, { repo, state, title }: SearchedPull): boolean => typeof url === "string" && typeof repo === "string" && STATES.includes(state as string) && typeof title === "string";

/**
 * The `gh` arguments that search `repositories` for the pull requests that mention `key`.
 *
 * @param key the ticket's key, such as `A11-240`
 * @param repositories the repositories to search, as `owner/name`
 */
const searchArgs = (key: string, repositories: readonly string[]): string[] =>
  ["search", "prs", `"${key}"`, ...repositories.flatMap((repo) => ["--repo", repo]), "--match", "title,body", "--limit", String(TICKET_PULLS_LIMIT), "--json", TICKET_PULLS_FIELDS];

/**
 * The pull requests of `repositories` whose title or body names `key`, or null for "could not ask". It names only the pull requests that mention the key: whether one is the ticket's or only mentions it is the caller's to judge.
 * Null is also given for a refused `gh`, an answer that does not parse, and a list at the search's limit, never "none names it". A pull request in a state this does not know, or with no address, fails the whole read: it is no reading of what is there.
 *
 * @param key the ticket's key, such as `A11-240`
 * @param repositories the repositories to search, as `owner/name`; none is an empty list
 * @param gh the plugin's `gh` runner
 */
export function pullsNaming(key: string, repositories: readonly string[], gh: Gh): readonly NamingPull[] | null {
  if (repositories.length === 0) return [];
  return searchNaming(key, repositories, gh);
}

/**
 * The search for the pull requests that name `key` in `repositories`, asked of `gh`: null when it will not answer.
 * A search the host will not answer is "could not ask", and the board asks again at its next start.
 *
 * @param key the ticket's key, such as `A11-240`
 * @param repositories the repositories to search, as `owner/name`
 * @param gh the runner that calls `gh`
 */
function searchNaming(key: string, repositories: readonly string[], gh: Gh): readonly NamingPull[] | null {
  try {
    return namingIn(gh(searchArgs(key, repositories)), key);
  } catch (error) {
    void error;
    return null;
  }
}

/**
 * The pull requests of the search's answer that name `key`, or null when the list is no reading: not a list, at the search's limit, or holding a pull request this cannot read.
 * GitHub's search is loose (it tokenises `A11-240` into `A11` and `240`), so the answer is narrowed to the pull requests whose title or body holds the key on word boundaries.
 *
 * @param text the search's answer, as JSON
 * @param key the ticket's key, such as `A11-240`
 */
function namingIn(text: string, key: string): readonly NamingPull[] | null {
  const found = JSON.parse(text);
  if (!Array.isArray(found) || found.length >= TICKET_PULLS_LIMIT) return null;
  const pulls = found.map(pullOf);
  if (pulls.includes(null)) return null;
  const names = new RegExp(`(?<![A-Za-z0-9])${escapeRegExp(key)}(?![A-Za-z0-9])`, "i");
  return found.flatMap((pull, index) => (names.test(`${pull.title}\n${pull.body ?? ""}`) ? [pulls[index]!] : []));
}

/**
 * One pull request of the search's answer as the contract has it, or null for one this cannot read.
 *
 * @param found one pull request of the search's answer
 */
function pullOf(found: any): NamingPull | null {
  const { url, state, body, title } = found ?? {};
  const repo = found?.repository?.nameWithOwner;
  return isReadable(url, { repo, state, title }) ? { url, repo, state, body: typeof body === "string" ? body : "" } : null;
}

/**
 * {@link pullsNaming} without holding the process still.
 *
 * @param key the ticket's key, such as `A11-240`
 * @param repositories the repositories to search, as `owner/name`; none is an empty list
 * @param gh the plugin's async `gh` runner
 */
export async function pullsNamingAsync(key: string, repositories: readonly string[], gh: AsyncGh): Promise<readonly NamingPull[] | null> {
  if (repositories.length === 0) return [];
  return searchNamingAsync(key, repositories, gh);
}

/**
 * {@link searchNaming} of `key` in `repositories` without holding the process still, asked of `gh`.
 * A search the host will not answer is "could not ask", and the board asks again at its next start.
 *
 * @param key the ticket's key, such as `A11-240`
 * @param repositories the repositories to search, as `owner/name`
 * @param gh the async runner that calls `gh`
 */
async function searchNamingAsync(key: string, repositories: readonly string[], gh: AsyncGh): Promise<readonly NamingPull[] | null> {
  try {
    return namingIn(await gh(searchArgs(key, repositories)), key);
  } catch (error) {
    void error;
    return null;
  }
}
