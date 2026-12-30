/**
 * WHICH REPOSITORY AN `edit` IS OF (HEY-593), settled once before any check and carried as `--repo`, so the head, the state and the send all name one.
 * A number alone names a pull request in every repository, and `edit` used to read it from the project's first one whatever checkout it was run in.
 */
import { REPO } from "../project/project-identity.ts";
import type { EditRepository, NamedRepositories, RepositoryFlag } from "./edit-repository.types.ts";
import type { CommandRead } from "./index.types.ts";
import { remoteSlugOf } from "./region-and-claim-checks/checkout-repository.ts";

/** The flags of `gh pr edit` whose value is free text, which is never read as a repository. */
const TEXT_FLAGS = new Set(["--body", "-b", "--body-file", "-F", "--title", "-t"]);
/** The short repository flag, with its value in the next argument (no group) or in this one. */
const SHORT_FLAG = /^-R(?:=?(.+))?$/;
/** What `gh` takes before `owner/name` and the API's path does not: the host, with or without its scheme. */
const HOST_PREFIX = /^(?:https?:\/\/)?github\.com\//i;

const UNKNOWN_REPOSITORY = "pr-open: REFUSED -- no `--repo` was given, and this directory's `origin` names no GitHub repository (or it is no checkout), so it cannot be said "
  + "which repository's pull request this number is. Run it from the pull request's worktree, or pass `--repo <owner/name>`. Nothing was sent to GitHub (HEY-593).";

/**
 * The arguments of an `edit` with its repository named as `--repo`, or why none can be named. A named one wins over the checkout's `origin`, and
 * `--repo` over `-R`. The project's own repository is left unnamed: every reader takes it when no flag says otherwise.
 * @param given the arguments after `edit`
 * @param git runs one git command
 */
export function editRepository(given: string[], git: CommandRead): EditRepository {
  const { others, long, short } = repositoriesNamed(given);
  if (long.length === 1 && short.length === 0) return { rest: given };
  const named = long.at(-1) ?? short.at(-1)?.replace(HOST_PREFIX, "");
  if (named !== undefined) return { rest: [...others, "--repo", named] };
  const own = remoteSlugOf(readableOrigin(git));
  if (own === undefined) return { refusal: UNKNOWN_REPOSITORY };
  return { rest: own.toLowerCase() === REPO.toLowerCase() ? given : [...given, "--repo", own] };
}

/**
 * `git` whose `origin` address is written as {@link remoteSlugOf} reads it: the host in lower case, no port in an `ssh://` address, and no
 * closing slash. An `edit` of such a checkout was sent before it read `origin`, and `create` reads `origin` as it did.
 */
const readableOrigin = (git: CommandRead): CommandRead => (arguments_) => git(arguments_).trim()
  .replace(/github\.com/i, "github.com").replace(/^(ssh:\/\/[^/]*github\.com):\d+/, "$1").replace(/\/$/, "");

/** `given` split into the values of `--repo`, the values of `-R`, and every other argument. */
function repositoriesNamed(given: readonly string[]): NamedRepositories {
  const named: NamedRepositories = { others: [], long: [], short: [] };
  for (let at = 0; at < given.length; at += 1) at += readArgument(given, at, named);
  return named;
}

/** Reads the argument at `at` of `given` into `named`, and answers how many of those after it were its value. */
function readArgument(given: readonly string[], at: number, named: NamedRepositories): number {
  if (!TEXT_FLAGS.has(given[at])) return readRepository(given, at, named);
  named.others.push(...given.slice(at, at + 2));
  return 1;
}

/** As {@link readArgument}, for the argument at `at` of `given` that is no text flag: a repository flag, or one of the others of `named`. */
function readRepository(given: readonly string[], at: number, named: NamedRepositories): number {
  const flag = repositoryFlagOf(given[at]);
  const value = flag.value ?? (flag.list === undefined ? undefined : given.at(at + 1));
  if (value === undefined || flag.list === undefined) {
    named.others.push(given[at]);
    return 0;
  }
  named[flag.list].push(value);
  return flag.value === undefined ? 1 : 0;
}

/** Which repository flag `argument` is, if any, and the value it carries in itself. PURE. */
function repositoryFlagOf(argument: string): RepositoryFlag {
  if (argument === "--repo") return { list: "long" };
  if (argument.startsWith("--repo=")) return { list: "long", value: argument.slice("--repo=".length) };
  const short = SHORT_FLAG.exec(argument);
  return short === null ? {} : { list: "short", value: short[1] };
}
