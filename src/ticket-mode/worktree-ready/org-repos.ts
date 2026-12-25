// @ts-check
import { existsSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import type { CodeHost, CodeHostRepositories, HostRepository, RepositoryListing } from "../../plugins/contracts/code-host.ts";
import { spliceJson } from "../settings-view/json-edit.ts";
import type { Git } from "./worktree.ts";

type Clones = Readonly<Record<string, string>>;

/** A repository name a folder can be made from: no path separators, and not a name that starts with a dot (the folder of `.github` is `github`). */
const FOLDER = /^[A-Za-z0-9][\w.-]*$/;

/** The repositories of the organisation, live and not archived, or why they could not be read. */
export type OrgReading = Readonly<{ repositories: readonly HostRepository[] }> | Readonly<{ unreadable: string }>;

/**
 * The repository each clone is of, by the host file's key for it. A clone that is not a main checkout of the code host's repository has none.
 * @param clones the machine's clones, by the host file's key
 * @param codeHost the code host that names the repositories
 */
const originsOf = (clones: Clones, codeHost: CodeHost): ReadonlyMap<string, HostRepository> =>
  new Map(Object.entries(clones).flatMap(([key, path]) => { const origin = originOf(path, codeHost); return origin === null ? [] : [[key, origin] as const]; }));

/**
 * `origin` of the checkout at `path`, as the code host names its repository, or null: not a main checkout, no `origin`, or another host's address. Reads `.git/config`, so it starts no process.
 * @param path the folder of the checkout
 * @param codeHost the code host that names the repository
 */
function originOf(path: string, codeHost: CodeHost): HostRepository | null {
  try {
    return repositoryAtFolder(path, codeHost);
  } catch {
    return null;
  }
}

function repositoryAtFolder(path: string, codeHost: CodeHost): HostRepository | null {
  const config = readFileSync(join(path, ".git", "config"), "utf8");
  const url = /\[remote "origin"\][^[]*?\burl\s*=\s*(\S+)/.exec(config)?.[1];
  return url === undefined ? null : codeHost.repositories?.repositoryOfRemote(url) ?? null;
}

const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/**
 * Every live repository of the organisations the machine's clones belong to. Unreadable, with the reason, when the code host lists none, there is no clone to name an organisation, or a list could not be read: a
 * caller never takes that for "the organisation has no more repositories".
 * @param clones the machine's clones, by the host file's key
 * @param codeHost the code host to list the organisation from
 */
export function readOrganisation(clones: Clones, codeHost: CodeHost): OrgReading {
  const found = listingOf(clones, codeHost);
  if ("unreadable" in found) return found;
  const { listing, owners } = found;
  if (listing.listRepositories === undefined) return organisationFrom(owners, owners.map((login) => listing.readRepositories({ login, kind: "organisation" })));
  return organisationListed(owners, owners.map((login) => listing.listRepositories!({ login, kind: "organisation" })));
}

/** How a reading that a rate limit stopped starts, so the doctor's row tells it from one a person has to mend. */
const RATE_LIMITED = "rate limited, retry after ";

/**
 * Whether the reason a reading gave is a rate limit, which passes by itself.
 * @param unreadable why the organisation could not be read
 */
export const isRateLimited = (unreadable: string): boolean => unreadable.startsWith(RATE_LIMITED);

/**
 * The organisation from its owners' lists, `null` where a list could not be read: unreadable naming the first such owner.
 * @param owners the owners of the machine's clones, in order
 * @param lists the repositories of each owner, in the order of `owners`, or null where they could not be read
 */
function organisationFrom(owners: readonly string[], lists: readonly (readonly HostRepository[] | null)[]): OrgReading {
  const failed = owners.find((_owner, at) => lists[at] === null);
  return failed !== undefined ? { unreadable: `the repositories of ${failed} could not be listed` } : { repositories: lists.flatMap((list) => list ?? []) };
}

/**
 * The organisation from what `listRepositories` answered of its owners: unreadable for the first one it could not list, with its reason.
 * @param owners the owners of the machine's clones, in order
 * @param listings the answer for each owner, in the order of `owners`
 */
function organisationListed(owners: readonly string[], listings: readonly RepositoryListing[]): OrgReading {
  const at = listings.findIndex((listed) => !Array.isArray(listed));
  if (at !== -1) return { unreadable: unlistedWords(owners[at], listings[at] as Exclude<RepositoryListing, readonly HostRepository[]>) };
  return { repositories: (listings as readonly (readonly HostRepository[])[]).flat() };
}

/** Why the repositories of `owner` were not `listed`, as the reading says it. */
const unlistedWords = (owner: string, listed: Exclude<RepositoryListing, readonly HostRepository[]>): string =>
  "rateLimitedUntil" in listed ? `${RATE_LIMITED}${listed.rateLimitedUntil}` : `the repositories of ${owner} could not be listed: ${listed.unreadable}`;

/**
 * What listing the organisation starts from: the code host's `repositories` group and the owners of the machine's clones, or why neither can be had.
 * @param clones the machine's clones, by the host file's key
 * @param codeHost the code host to list the organisation from
 */
function listingOf(clones: Clones, codeHost: CodeHost): Readonly<{ listing: CodeHostRepositories; owners: readonly string[] }> | Readonly<{ unreadable: string }> {
  const listing = codeHost.repositories;
  if (listing === undefined) return { unreadable: "the code host lists no repositories" };
  const owners = ownersOf(clones, codeHost);
  if (owners.length === 0) return { unreadable: "no clone names the organisation: none has an origin the code host knows" };
  return { listing, owners };
}

/**
 * The organisations the machine's clones belong to: {@link organisationsAmong} the repositories of their `origin` remotes, in the order the clones are listed.
 * @param clones the machine's clones, by the host file's key
 * @param codeHost the code host that names the repositories
 */
export function ownersOf(clones: Clones, codeHost: CodeHost): readonly string[] {
  return organisationsAmong([...originsOf(clones, codeHost).values()].map(({ fullName }) => fullName));
}

/**
 * The owners the repositories `fullNames` make an organisation of. An owner of a single one is one only when it is the only owner: a clone of a person's fork beside the organisation's own does not make the person's account an organisation whose every
 * repository the board would clone.
 * @param fullNames the `owner/name` of each clone, in the order the clones are listed
 */
export function organisationsAmong(fullNames: readonly string[]): readonly string[] {
  const owners = fullNames.map((fullName) => fullName.split("/")[0]);
  const once = owners.filter((owner, at) => owners.findIndex((other) => same(other, owner)) === at);
  const clonesOf = (owner: string): number => owners.filter((other) => same(other, owner)).length;
  const several = once.filter((owner) => clonesOf(owner) > 1);
  return once.length > 1 && several.length > 0 ? several : once;
}

/**
 * {@link readOrganisation} without holding the process still (A11-282): the owners' lists are asked together through the code host's `readRepositoriesAsync`, and through its synchronous `readRepositories` for a host that has none (contract
 * before 2.2). The answer is the same.
 * @param clones the machine's clones, by the host file's key
 * @param codeHost the code host to list the organisation from
 */
export async function readOrganisationAsync(clones: Clones, codeHost: CodeHost): Promise<OrgReading> {
  const found = listingOf(clones, codeHost);
  if ("unreadable" in found) return found;
  const { listing, owners } = found;
  const lists = await Promise.all(owners.map((login) => {
    const owner = { login, kind: "organisation" } as const;
    return listing.readRepositoriesAsync === undefined ? listing.readRepositories(owner) : listing.readRepositoriesAsync(owner);
  }));
  return organisationFrom(owners, lists);
}

/**
 * The repositories of `live` that the host file holds no clone of.
 * @param live the live repositories of the organisation
 * @param clones the machine's clones, by the host file's key
 * @param codeHost the code host that names the repositories
 */
export function unclonedOf(live: readonly HostRepository[], clones: Clones, codeHost: CodeHost): readonly HostRepository[] {
  return live.filter((repository) => cloneKeyOf(repository, clones, codeHost) === null);
}

/**
 * The key the host file holds the repository under, or null when it holds no clone of it: its name, unless that key's clone says it is another repository, else the key of a clone whose origin is it (a repository the host calls
 * `main-app` is the clone of `acme/web`).
 * @param repository the repository to find the clone of
 * @param clones the machine's clones, by the host file's key
 * @param codeHost the code host that names the repositories
 */
export function cloneKeyOf(repository: HostRepository, clones: Clones, codeHost: CodeHost): string | null {
  const origins = originsOf(clones, codeHost);
  const named = origins.get(repository.name);
  const keyIsClone = Object.hasOwn(clones, repository.name) && (named === undefined || same(named.fullName, repository.fullName));
  if (keyIsClone) return repository.name;
  for (const [key, origin] of origins) if (same(origin.fullName, repository.fullName)) return key;
  return null;
}

/**
 * The live repository a worker's `where` names: `owner/name` or a repository's address as its first word (`acme/corpus: the code lives there`), or a bare name that is the whole of it or ends before a colon (`corpus`, `corpus: the
 * code lives there`), which must be one repository's name in the list or the key of a clone. A sentence that merely starts with a repository's name (`Control plane belongs to another team`) names none. Null for a name no live repository
 * has: archived, outside the organisation or unknown.
 * @param text the worker's `where` text
 * @param options the organisation's live repositories, the machine's clones and the code host that names the repositories
 * @param options.live the live repositories of the organisation
 * @param options.clones the machine's clones, by the host file's key
 * @param options.codeHost the code host that names the repositories
 */
export function namedIn(text: string, options: { live: readonly HostRepository[]; clones: Clones; codeHost: CodeHost }): HostRepository | null {
  const { live, clones, codeHost } = options;
  const word =text.trim().split(/\s+/)[0]?.replace(/[:;,.]+$/, "") ?? "";
  const fullName = /(?:^|\/)([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(word)?.[1];
  if (fullName !== undefined) return live.find((repository) => same(repository.fullName, fullName)) ?? null;
  const bare = /^([\w.-]+)\s*(?::|$)/.exec(text.trim())?.[1];
  if (bare === undefined) return null;
  return live.find((repository) => repository.name === bare) ?? live.find((repository) => same(repository.name, bare)) ?? liveCloneKeyed({ key: bare, live, clones, codeHost });
}

/**
 * The live repository the clone held under `key` (in any case) is of, or null: the key is no clone's, or its origin is not in the list.
 * @param found the key and the lists it is read against
 * @param found.key the host file's key of the clone, in any case
 * @param found.live the live repositories of the organisation
 * @param found.clones the machine's clones, by the host file's key
 * @param found.codeHost the code host that names the repositories
 */
function liveCloneKeyed({ key, live, clones, codeHost }: Readonly<{ key: string; live: readonly HostRepository[]; clones: Clones; codeHost: CodeHost }>): HostRepository | null {
  const held = Object.keys(clones).find((candidate) => same(candidate, key));
  const origin = held === undefined ? undefined : originsOf(clones, codeHost).get(held);
  return origin === undefined ? null : live.find((repository) => same(repository.fullName, origin.fullName)) ?? null;
}

/**
 * The https address `git clone` takes for the repository: the form of the existing clones' `origin`.
 * @param repository the repository to clone
 */
export const remoteOf = (repository: HostRepository): string => `https://github.com/${repository.fullName}.git`;

/** What the board needs to clone a repository: the machine's `clones`, read only, `recordClone`, which keeps a new clone in the caller's own record of them (the pool's settings), the host file to record it in, `git`, and how long a clone may take. */
export type CloneSeams = Readonly<{ clones: Clones; recordClone: (key: string, path: string) => void; hostFile: string | undefined; codeHost: CodeHost; git: Git; timeoutMs?: number }>;

const MS_PER_SECOND = 1000;
/** The permission bits of a file's mode, without its type. */
const PERMISSION_BITS = 0o777;
const spanWords = (ms: number): string => (ms >= MS_PER_SECOND ? `${Math.round(ms / MS_PER_SECOND)} seconds` : `${ms} ms`);

/** How long one clone may run before the board stops waiting for it: a stalled network must not hold a run, a Retry and the sweep for ever. */
export const CLONE_TIMEOUT_MS = 600_000;

/** The staging folders a `git clone` is still writing to, until that git process has ended: a clone the board stopped waiting for is still running, and a second clone must not start in its folder. */
const cloningNow = new Set<string>();

/**
 * The key `repository` is held under, cloning it first when the host file holds no clone of it: into a staging folder beside the others in `clones`, renamed to the repository's folder once git is done (a clone cut short by a restart leaves only
 * the staging folder, which is never taken for a clone), then recorded in the host file and through `recordClone`. THROWS with the reason when it cannot (a name no folder can be made from, a folder that is taken by something else, no folder to
 * clone into, a clone that git refuses or that takes too long, a host file that cannot be written). A clone made and then not recorded is found by its folder by the next call, which records it.
 * @param repository the repository to hold a clone of
 * @param seams what the clone needs
 * @param seams.clones the machine's clones, read only
 * @param seams.recordClone keeps a new clone in the pool's settings
 * @param seams.hostFile the host file to record the clone in, or undefined when the board does not know it
 * @param seams.codeHost the code host that names the repositories
 * @param seams.git runs git in the folder that holds the clones
 * @param seams.timeoutMs how long the clone may take, CLONE_TIMEOUT_MS when not given
 */
export async function ensureCloned(repository: HostRepository, { clones, recordClone, hostFile, codeHost, git, timeoutMs = CLONE_TIMEOUT_MS }: CloneSeams): Promise<string> {
  const held = cloneKeyOf(repository, clones, codeHost);
  if (held !== null) return held;
  const slot = cloneSlotOf(repository, clones, hostFile);
  await cloneIfAbsent(repository, slot, { codeHost, git, timeoutMs });
  addCloneToHostFile(slot.hostFile, repository.name, slot.path);
  recordClone(repository.name, slot.path);
  return repository.name;
}

function cloneSlotOf(repository: HostRepository, clones: Clones, hostFile: string | undefined): Readonly<{ root: string; folder: string; path: string; hostFile: string }> {
  const folder = repository.name.replace(/^\.+/, "");
  const root = cloneRoot(clones);
  if (!FOLDER.test(folder) || basename(folder) !== folder) throw new Error(`${repository.fullName} cannot be cloned: ${JSON.stringify(repository.name)} is not a name a folder can be made from`);
  if (root === null) throw new Error(`${repository.fullName} cannot be cloned: the host file holds no clone to say where this machine keeps them`);
  if (hostFile === undefined) throw new Error(`${repository.fullName} cannot be cloned: the board does not know its host file, so it could not record the clone`);
  return { root, folder, path: join(root, folder), hostFile };
}

async function cloneIfAbsent(repository: HostRepository, slot: Readonly<{ root: string; folder: string; path: string }>, { codeHost, git, timeoutMs }: Readonly<{ codeHost: CodeHost; git: Git; timeoutMs: number }>): Promise<void> {
  if (existsSync(slot.path)) {
    const origin = originOf(slot.path, codeHost);
    if (origin === null || !same(origin.fullName, repository.fullName)) throw new Error(`${repository.fullName} cannot be cloned: ${slot.path} exists and is not a clone of it`);
  } else {
    await cloneIntoStaging(repository, { root: slot.root, staging: join(slot.root, `.${slot.folder}.cloning`), path: slot.path, git, timeoutMs });
  }
}

/**
 * Clones `repository` into `staging` and renames it to `path` once git is done. The board stops WAITING for a clone after `timeoutMs`, but cannot stop git, so the folder stays taken ({@link cloningNow}) until the git process itself ends, and
 * a clone abandoned that way is cleared then, never under the process. A second clone of the same repository meanwhile is refused, not started beside the first. THROWS with the reason.
 * The clone takes the credentials the host's global git config already holds, which `host:check` keeps in place. The staging folder is cleared before it is released, so a clone started the moment it is released finds it empty.
 * @param repository the repository to clone
 * @param plan where the clone goes
 * @param plan.root the folder the clones are kept in
 * @param plan.staging the folder git clones into until it is done
 * @param plan.path the folder the finished clone is renamed to
 * @param plan.git runs git in the root folder
 * @param plan.timeoutMs how long the clone may take
 */
async function cloneIntoStaging(repository: HostRepository, { root, staging, path, git, timeoutMs }: Readonly<{ root: string; staging: string; path: string; git: Git; timeoutMs: number }>): Promise<void> {
  const attempt = { abandoned: false };
  const work = startCloning(repository, { root, staging, git, attempt });
  await awaitClone(repository, {
    work, staging, path, timeoutMs,
    abandon: () => {
      attempt.abandoned = true;
    },
  });
}

function startCloning(repository: HostRepository, { root, staging, git, attempt }: Readonly<{ root: string; staging: string; git: Git; attempt: { abandoned: boolean } }>): Promise<string> {
  if (cloningNow.has(staging)) throw new Error(`${repository.fullName} cannot be cloned: an earlier clone of it is still running`);
  cloningNow.add(staging);
  rmSync(staging, { recursive: true, force: true });
  const work = git(root, ["clone", "--quiet", remoteOf(repository), staging]);
  void work.then(() => undefined, () => undefined).then(() => {
    if (attempt.abandoned) rmSync(staging, { recursive: true, force: true });
    cloningNow.delete(staging);
  });
  return work;
}

async function awaitClone(repository: HostRepository, { work, staging, path, timeoutMs, abandon }: Readonly<{ work: Promise<string>; staging: string; path: string; timeoutMs: number; abandon: () => void }>): Promise<void> {
  try {
    await within(work, timeoutMs, `the clone of ${repository.fullName}`);
    renameSync(staging, path);
  } catch (err) {
    abandon();
    throw err;
  }
}

/**
 * `work`, or a rejection once `ms` have passed. The work is not stopped: see {@link cloneIntoStaging}.
 * @param work the promise to wait for
 * @param ms how long to wait, in milliseconds
 * @param what what is waited for, named in the rejection
 */
function within<T>(work: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const limit = new Promise<never>((_resolve, reject) => { timer = setTimeout(() => { reject(new Error(`${what} took more than ${spanWords(ms)}`)); }, ms); });
  return Promise.race([work, limit]).finally(() => { clearTimeout(timer); });
}

/**
 * Adds `name` -> `path` to the `clones` of the host file at `hostFile`, as a splice that keeps every other byte, written whole beside the file and renamed over it. A host file that is a link is written where the link points, so the link
 * stays one.
 * @param hostFile the host file to record the clone in
 * @param name the repository's name, the key the clone is recorded under
 * @param path the folder of the clone
 */
export function addCloneToHostFile(hostFile: string, name: string, path: string): void {
  const real = realpathSync(hostFile);
  const next = spliceJson(readFileSync(real, "utf8"), [{ path: ["clones", name], value: path }]);
  const temporary = `${real}.${process.pid}.tmp`;
  writeFileSync(temporary, next, { mode: statSync(real).mode & PERMISSION_BITS });
  renameSync(temporary, real);
}

/**
 * The folder the machine keeps its clones in: the one most of them are in, the first listed on a tie. Null with no clone.
 * @param clones the machine's clones, by the host file's key
 */
export function cloneRoot(clones: Clones): string | null {
  const parents = Object.values(clones).map((path) => dirname(path));
  const count = (parent: string): number => parents.filter((other) => other === parent).length;
  return parents.reduce<string | null>((best, parent) => (best === null || count(parent) > count(best) ? parent : best), null);
}
