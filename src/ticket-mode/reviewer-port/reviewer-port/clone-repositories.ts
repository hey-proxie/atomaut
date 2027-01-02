// @ts-check
/** The repositories the host's clones are checkouts of, from the declaration or each clone's `origin`, read without holding the loop, and so the repositories the pool reviews. */

import { existsSync } from "node:fs";

import { sandboxGitEnvironment } from "../../../lib/git-environment.ts";
import { realExecAsync } from "../../../plugins/programs/real-seams.ts";
import { cloneOfRepository, repositoryOfClone } from "../../../project/declared-clone.ts";
import { isReviewerGateLoaded, reviewerGate } from "../gate-modules.ts";
import type { Clock, OriginReader,OriginRun } from "../reviewer-port.types.ts";
import type { ClonedRepository,Clones, KeptOrigin, OriginAnswer, OriginReads } from "./clone-repositories.types.ts";

/** How long one clone's `origin` is read for, so a clone on a stalled mount keeps a sweep waiting for no longer. */
const ORIGIN_TIMEOUT_MS = 3000;

/** How long a read origin is kept before {@link warmOrigins} reads it again: the sweeps ask every few minutes, and a clone's remote does not change under them. */
const ORIGIN_KEPT_MS = 300_000;

const origins = new Map<string, KeptOrigin>();

/**
 * Read the `origin` of every clone whose kept answer is older than {@link ORIGIN_KEPT_MS}, together and without holding the loop, and answer the reader of the kept answers (A11-282). The sweeps ask for every clone's
 * origin at once, and each of those was a `git` the board thread waited on: a clone read every five minutes, on a host under load, was a hold of 100 ms and more for each. A sweep warms the answers first and then reads them
 * from the cache. Never rejects: a clone it cannot read is kept as having none, but a `git` that was cut off or did not start says nothing, and the answer before it stands. THE READER IS THE ANSWER (A11-433): the lookups that need an origin take it as an argument, so none can read the cache before it is warmed.
 *
 * @param clones the host's clones, by key
 * @param run asks one clone for its `origin`; {@link realOriginRun} on a machine
 * @param now the clock, in epoch ms
 */
export async function warmOrigins(clones: Clones, run: OriginRun, now: Clock = Date.now): Promise<OriginReader> {
  const stale = [...new Set(Object.values(clones))].filter((path) => {
    const held = origins.get(path);
    return held === undefined || now() - held.at >= ORIGIN_KEPT_MS;
  });
  await Promise.all(stale.map((path) => warmOrigin(path, { now, run })));
  return keptOriginOf;
}

/**
 * Reads the `origin` of the clone at `path` into the kept answers. A clone that is not on this machine has no origin to read, and asking `git` for it
 * would only wait for the answer `git` gives: none.
 *
 * @param path the clone's checkout
 * @param reads what the sweep reads a clone with
 * @param reads.now the clock, in epoch ms
 * @param reads.run runs `git remote get-url origin` there
 */
async function warmOrigin(path: string, { now, run }: OriginReads): Promise<void> {
  if (!existsSync(path)) return void origins.set(path, { at: now(), url: undefined });
  const answer = await run(path);
  origins.set(path, { at: now(), url: originIn(answer, origins.get(path)?.url) });
}

/**
 * The one real {@link OriginRun}: the clone's `git`, cut off after {@link ORIGIN_TIMEOUT_MS}, with every `GIT_*` variable taken off.
 *
 * @param path the clone's checkout
 */
export const realOriginRun: OriginRun = (path) => {
  const environment = sandboxGitEnvironment();
  const withoutEnvironment = Object.keys(process.env).filter((name) => !Object.hasOwn(environment, name));
  const kept = Object.fromEntries(Object.entries(environment).filter((pair): pair is [string, string] => pair[1] !== undefined));
  return realExecAsync("git", ["-C", path, "remote", "get-url", "origin"], { env: kept, withoutEnv: withoutEnvironment, timeoutMs: ORIGIN_TIMEOUT_MS });
};

/** The origin URL a `git remote get-url` that ended with `status` and printed `stdout` says, or the one read `before` for a `git` that ended with no status. PURE. */
function originIn({ status, stdout }: OriginAnswer, before: string | undefined): string | undefined {
  if (status === null) return before;
  return status === 0 ? stdout.trim() : undefined;
}

/**
 * The `origin` URL of the clone at `path` as {@link warmOrigins} last read it. IT SPAWNS NOTHING (A11-433): it once read a clone the cache missed with a synchronous `git`, on the board thread. An answer older than
 * {@link ORIGIN_KEPT_MS} is still the last one read, since a clone's remote does not change under the board.
 */
export function keptOriginOf(path: string): string | undefined {
  return origins.get(path)?.url;
}

/** The key under which `clones` lists the clone of `repository` (`owner/name`), or undefined when it lists none: a writer places a ticket by this key, and two keys for one repository answer one (HEY-706). `remote` is the reader {@link warmOrigins} answers. */
export function cloneKeyForRepository(clones: Clones, repository: string, remote: OriginReader): string | undefined {
  const { config, identity } = reviewerGate();
  return cloneOfRepository(clones, repository, { code: config.homeProjectDeclaration().code, owner: identity.REPO.split("/", 1)[0], remote })?.key;
}

/**
 * The repositories the code host is asked about when a ticket's pull requests are looked up: the ones the pool reviews ({@link reviewedRepositoriesOf}). A board with no reviewer loads no gate to name those, and asks about the
 * repositories its clones are checkouts of, as their remotes (`remote`) name them.
 * @param clones the host's clones, by key
 * @param remote the reader {@link warmOrigins} answers
 */
export function searchedRepositoriesOf(clones: Clones, remote: OriginReader): string[] {
  if (isReviewerGateLoaded()) return reviewedRepositoriesOf(clones, remote);
  return [...new Set(Object.entries(clones).map(([key, path]) => remoteRepositoryOf(key, path, remote)))];
}

/** The repository the clone `key` at `path` is the checkout of, by its remote alone (`remote`). THROWS when that names none, since a search that left it out would read as no pull request there. */
function remoteRepositoryOf(key: string, path: string, remote: OriginReader): string {
  const repository = repositoryOfClone(key, path, { code: [], remote });
  if (repository === undefined) throw new Error(`the clone ${key} has no remote that names its repository`);
  return repository;
}

/**
 * The repositories whose open pull requests the pool reviews (A11-119): the primary's, the project's declared ones, and the repositories the host's clones are checkouts of. These are the repositories the reviewer plugin
 * gives a seat to, so a pull request of any other is one no reviewer could start for. A clone's repository is found from the declaration or its git remote (`remote`, the reader {@link warmOrigins} answers), never from its key (A11-360: the key `github` of the clone
 * of `.github` listed `a11ign/github`). A clone whose remote cannot be read is listed under its key as a name, as `clones` lists a clone (`doctor` fails a key that is no repository).
 */
export function reviewedRepositoriesOf(clones: Clones, remote: OriginReader): string[] {
  const { config, identity } = reviewerGate();
  return oncePerRepository([identity.REPO, ...config.homeProjectDeclaration().code.map((declared) => declared.repo), ...repositoriesOfClones(clones, remote).map(({ repository }) => repository)]);
}

/** `repositories` with each listed once, in its first spelling: GitHub's names are the same in any case, and an origin may spell one unlike the declaration. PURE. */
const oncePerRepository = (repositories: readonly string[]): string[] => new Map(repositories.toReversed().map((repository) => [repository.toLowerCase(), repository])).values().toArray().toReversed();

/**
 * Each clone of `clones` with the repository it is the checkout of: its remote's, else the declaration's, else its key taken as a name under the primary's owner (A11-360).
 *
 * @param clones the host's clones, by key
 * @param remote the reader {@link warmOrigins} answers
 */
function repositoriesOfClones(clones: Clones, remote: OriginReader): ClonedRepository[] {
  const { config, identity } = reviewerGate();
  const owner = identity.REPO.split("/", 1)[0];
  const code = config.homeProjectDeclaration().code;
  return Object.entries(clones).map(([key, path]) => ({ key, repository: repositoryOfClone(key, path, { code, remote }) ?? `${owner}/${key}` }));
}
