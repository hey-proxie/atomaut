/**
 * Every call is the person's own `gh` login, with no role environment, and every read goes through the plugin's one runner, so this file spawns nothing.
 * A read answers `null` for "could not ask", never for "there is none".
 * THE DOCTOR'S LISTING IS THE EXCEPTION (HEY-75): `listRepositories` runs as the workers' account where the environment names none, guarded as the doctor's other calls are, and says why it could not list.
 */
import type { CodeHostRepositories, HostRepository, RepositoryListing, RepositoryOwner } from "../../../src/plugins/contracts/code-host/repository-picking.types.ts";
import type { Offering } from "../../../src/plugins/has-features.types.ts";
import type { PluginDependencies } from "../../../src/plugins/manifest.ts";
import { rateLimitedUntilIn } from "../app-token/rate-limit.ts";
import { guardedExec } from "../checks/doctor-gh.ts";
import { asyncGhRunner, GhFailureError, ghRunner } from "../gh.ts";
import type { AsyncGh, Gh } from "../index.types.ts";
import { readOwnLogin } from "../pulls/pull-feedback/own-login.ts";
import type { GhFactory, ListedRepository } from "./repositories.types.ts";
import { repositoryCloneArguments } from "./repository-arguments.ts";

/** The most repositories one `gh repo list` returns. A list AT this length may be cut short, so it is no reading (`null`), as `openPullUrlsOf`'s is not. */
export const REPOSITORY_LIST_LIMIT = 1000;

/** How long one clone may run: `GH_TIMEOUT_MS` is meant for API reads, and would cut off a large repository. */
export const CLONE_TIMEOUT_MS = 600_000;

const SEGMENT = "[A-Za-z0-9._-]+";
/** `https://github.com/o/n`, `http://`, `git+https://`, `ssh://git@github.com/o/n` and `git://`, each with an optional user and port. */
const URL_REMOTE = new RegExp(String.raw`^(?:git\+)?(?:https?|ssh|git)://(?:[^@/]+@)?github\.com(?::\d+)?/(${SEGMENT})/(${SEGMENT}?)(?:\.git)?/?$`, "i");
/** `git@github.com:o/n`. */
const SCP_REMOTE = new RegExp(String.raw`^(?:[^@/\s]+@)?github\.com:(${SEGMENT})/(${SEGMENT}?)(?:\.git)?/?$`, "i");

/**
 * A word of a command as a person would type it: quoted when a shell would split or expand it.
 * @param word the word as it is passed to the command
 */
const shellWord = (word: string): string => (/^[A-Za-z0-9_@%+=:,./~-]+$/.test(word) ? word : `'${word.replaceAll("'", String.raw`'\''`)}'`);

/**
 * The command `cloneRepository` runs, as a person would type it.
 * @param fullName the repository to clone, as owner/name
 * @param path the directory the clone is made in
 */
export const cloneCommand = (fullName: string, path: string): string => ["gh", ...repositoryCloneArguments(fullName, path)].map(shellWord).join(" ");

/**
 * The first line of `text` that says something, or "".
 * @param text the text whose first line is wanted
 */
const firstLineOf = (text: string): string => text.split("\n").map((line) => line.trim()).find((line) => line !== "") ?? "";

/**
 * The arguments that list the owner's repositories. With no owner, `gh repo list` lists the signed-in account's own repositories, private ones included.
 * @param owner the account or organisation whose repositories are listed
 */
const listArguments = (owner: RepositoryOwner): string[] =>
  ["repo", "list", ...(owner.kind === "account" ? [] : [owner.login]), "--no-archived", "--limit", String(REPOSITORY_LIST_LIMIT), "--json", "name,nameWithOwner"];

/**
 * The `repositories` group of the GitHub code host. A caller that gives no asynchronous exec (a CLI command's) gets no asynchronous read, and its caller reads through the synchronous one.
 * @param dependencies the plugin's dependencies: its exec, an asynchronous exec when the caller has one, and the environment
 * @param listingDirectory the `gh` folder `listRepositories` runs as, absent for the environment's own
 */
export function createRepositories(dependencies: Pick<PluginDependencies, "exec"> & Partial<Pick<PluginDependencies, "execAsync" | "env">>, listingDirectory?: string): Offering<CodeHostRepositories, "listRepositories"> {
  const gh = ghRunner(dependencies);
  const cloning = ghRunner(dependencies, { timeoutMs: CLONE_TIMEOUT_MS });
  return {
    ...listingsOf(gh, () => listingGh(dependencies, listingDirectory)),
    ...asyncReadingOf(dependencies.execAsync),
    repositoryOfRemote,
    cloneCommand,
    cloneRepository: (fullName, path) => cloneAs(cloning, fullName, path),
  };
}

/** The reads of owners and their repositories through `gh`; `listRepositories` makes its own with `listing`, for each call. */
const listingsOf = (gh: Gh, listing: GhFactory): Required<Pick<CodeHostRepositories, "readOwners" | "readRepositories" | "listRepositories">> => ({
  readOwners: () => readOwners(gh),
  readRepositories: (owner) => readRepositories(owner, gh),
  listRepositories: (owner) => listRepositories(owner, listing()),
});

/** The `gh` of one listing over `dependencies`: guarded, so a sign-in made since the last one is seen, and as the account in `directory` where one is named. */
const listingGh = (dependencies: Pick<PluginDependencies, "exec"> & Partial<Pick<PluginDependencies, "env">>, directory: string | undefined): Gh =>
  ghRunner({ exec: guardedExec({ exec: dependencies.exec, env: dependencies.env ?? {} }) }, { environment: directory === undefined ? {} : { GH_CONFIG_DIR: directory } });

function asyncReadingOf(execAsync: PluginDependencies["execAsync"] | undefined): Pick<CodeHostRepositories, "readRepositoriesAsync"> {
  if (execAsync === undefined) return {};
  const asking = asyncGhRunner({ execAsync });
  return { readRepositoriesAsync: (owner: RepositoryOwner) => readRepositoriesAsync(owner, asking) };
}

/**
 * Clones `fullName` to `path`: null once cloned, else the first line of why not. `gh repo clone` hands git its own credential helper, so a private repository clones with the same login.
 * @param gh runs `gh` with the arguments and answers what it printed
 * @param fullName the repository to clone, as owner/name
 * @param path the directory the clone is made in
 */
function cloneAs(gh: Gh, fullName: string, path: string): string | null {
  try {
    gh(repositoryCloneArguments(fullName, path));
    return null;
  } catch (error) {
    const said = error instanceof GhFailureError ? firstLineOf(error.stderr) : "";
    return said === "" ? firstLineOf((error as Error).message) || "gh failed" : said;
  }
}

/**
 * {@link readRepositories} without holding the process still: the board's clone sweep lists the organisation on its own thread, where a synchronous `gh` of a second held every write.
 * @param owner the account or organisation whose repositories are listed
 * @param gh runs `gh` with the arguments and resolves with what it printed
 */
export async function readRepositoriesAsync(owner: RepositoryOwner, gh: AsyncGh): Promise<readonly HostRepository[] | null> {
  try {
    return repositoriesOf(await gh(listArguments(owner)));
  } catch (error) {
    void error;
    return null;
  }
}

/**
 * The repositories `gh repo list` printed, by name; null when it answers another shape or is cut off at its limit.
 * @param printed the output of `gh repo list`
 */
function repositoriesOf(printed: string): readonly HostRepository[] | null {
  const listed: unknown = JSON.parse(printed);
  if (!Array.isArray(listed) || listed.length >= REPOSITORY_LIST_LIMIT) return null;
  const repositories = listed.map((entry: ListedRepository): HostRepository | null =>
    (typeof entry?.name === "string" && typeof entry.nameWithOwner === "string" ? { name: entry.name, fullName: entry.nameWithOwner } : null));
  return repositories.includes(null) ? null : (repositories as HostRepository[]).toSorted((a, b) => a.name.localeCompare(b.name) || a.fullName.localeCompare(b.fullName));
}

/**
 * The owner's repositories, archived ones left out, by name; null when the call fails, answers another shape, or is cut off at its limit.
 * @param owner the account or organisation whose repositories are listed
 * @param gh runs `gh` with the arguments and answers what it printed
 */
export function readRepositories(owner: RepositoryOwner, gh: Gh): readonly HostRepository[] | null {
  try {
    return repositoriesOf(gh(listArguments(owner)));
  } catch (error) {
    void error;
    return null;
  }
}

/**
 * {@link readRepositories} that says why it could not list: when to ask again for a rate limit, else the first line of the reason.
 * @param owner the account or organisation whose repositories are listed
 * @param gh runs `gh` with the arguments and answers what it printed
 */
export function listRepositories(owner: RepositoryOwner, gh: Gh): RepositoryListing {
  try {
    return repositoriesOf(gh(listArguments(owner))) ?? { unreadable: `\`gh repo list\` answered another shape, or a list cut off at ${REPOSITORY_LIST_LIMIT}` };
  } catch (error) {
    return notListed(error);
  }
}

/** What {@link listRepositories} answers of the `error` its call threw. */
function notListed(error: unknown): RepositoryListing {
  const why = firstLineOf(error instanceof GhFailureError ? error.stderr : (error as Error).message) || "gh failed";
  const rateLimitedUntil = rateLimitedUntilIn(why);
  return rateLimitedUntil === null ? { unreadable: why } : { rateLimitedUntil };
}

/**
 * The signed-in account first, then the organisations it belongs to, by login; null when either call fails. The caller says so and acts on nothing.
 * @param gh runs `gh` with the arguments and answers what it printed
 */
export function readOwners(gh: Gh): readonly RepositoryOwner[] | null {
  try {
    return ownersOfAccount(gh);
  } catch (error) {
    void error;
    return null;
  }
}

/**
 * The signed-in account first, then the organisations it belongs to, by login, read with `gh`; null when the account cannot be read. THROWS when a call fails.
 * The account is read as the person's own login: a GitHub App's installation token cannot list a person's organisations.
 * @param gh runs `gh` with the arguments and answers what it printed
 */
function ownersOfAccount(gh: Gh): readonly RepositoryOwner[] | null {
  const login = readOwnLogin(gh);
  if (login === null) return null;
  const organisations = gh(["api", "user/orgs", "--paginate", "--jq", ".[].login"]).split("\n").map((line) => line.trim()).filter((line) => line !== "").toSorted((a, b) => (a < b ? -1 : Number(a > b)));
  return [{ login, kind: "account" }, ...organisations.map((org): RepositoryOwner => ({ login: org, kind: "organisation" }))];
}

/**
 * The repository a git remote URL names, as written in it, or null for another host's URL.
 * @param url the remote URL, as git prints it
 */
export function repositoryOfRemote(url: string): HostRepository | null {
  const match = URL_REMOTE.exec(url.trim()) ?? SCP_REMOTE.exec(url.trim());
  return match === null ? null : { name: match[2], fullName: `${match[1]}/${match[2]}` };
}
