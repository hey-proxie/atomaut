/**
 * Where the clone of a declared code repository lives, from `clones`. A clone is listed under the repository's NAME (`.github`, `a11ign.github.io`: what `git clone` makes, and what
 * a reviewer of a repository the project does not declare is found by) or under its declared KEY (`github`), and the two differ for any repository whose name holds a character the key cannot
 * (a key is `[a-z0-9-]`, ADR 0040). The KEY is asked first, then the repository's
 * NAME. The name is no answer when ANY OTHER declared repository has it for its key or its own name (the primary's `a11ign` included): that clone is that repository's checkout, not this one's, as
 * `clonedSeatOf` refuses the same clash. The primary (`""`) has no declared clone: its checkout is the tick's own.
 *
 * It lives apart from `host-config.ts` because that module resolves the project at import and a doctor must still run, and say so, on a machine where none resolves.
 */

import type { CloneLookup, CloneRepositoryReads, DeclaredRepository, ListedClone, RepositoryLookupReads } from "./declared-clone.types.ts";

const nameOf = (repository: string): string | undefined => repository.split("/").pop();

/**
 * @param clones `host.json`'s `clones`, by key or by repository name
 * @param key the declared key to find the clone of
 * @param code the project's declared code repositories
 * @returns the clone, or the names it was looked up under
 */
export function cloneOfDeclared(clones: Readonly<Record<string, string>> | undefined, key: string, code: readonly DeclaredRepository[]): CloneLookup {
  const name = key === "" ? undefined : nameOf(code.find((declared) => declared.key === key)?.repo ?? "");
  const isShared = name === undefined || name === "" || name === key || code.some((other) => other.key !== key && (other.key === name || nameOf(other.repo) === name));
  const tried = isShared ? [key] : [key, name];
  if (clones === undefined) return { tried };
  const found = tried.find((candidate) => Object.hasOwn(clones, candidate));
  return found === undefined ? { tried } : { clone: clones[found] };
}

/**
 * THE CLONE OF A REPOSITORY (`owner/name`), by what each clone is the checkout of ({@link repositoryOfClone}), and else by its key taken as a name under `owner`. Names are compared without regard to case, as GitHub reads them.
 * Two keys for one repository are one: the key that is the repository's name wins, else the first one listed.
 * @param clones `host.json`'s `clones`
 * @param repository `owner/name`
 * @param reads the declared repositories, the remote reader and the owner an unread clone's key is a name under
 * @param reads.code the project's declared code repositories
 * @param reads.remote reads the URL of the git remote at a path, undefined when it cannot
 * @param reads.owner the owner an unread clone's key is a name under
 * @returns the clone's key and path, or undefined when no clone is that repository's
 */
export function cloneOfRepository(clones: Readonly<Record<string, string>>, repository: string, { code, remote, owner }: Readonly<RepositoryLookupReads>): ListedClone | undefined {
  const wanted = repository.toLowerCase();
  const found = Object.entries(clones).filter(([key, path]) => (repositoryOfClone(key, path, { code, remote }) ?? `${owner}/${key}`).toLowerCase() === wanted);
  const chosen = found.find(([key]) => key.toLowerCase() === nameOf(wanted)) ?? found.at(0);
  return chosen === undefined ? undefined : { key: chosen[0], path: chosen[1] };
}

/**
 * THE REPOSITORY (`owner/name`) A CLONE IN `clones` IS THE CHECKOUT OF. A key is a LOCAL name: the repository is the one the clone's own git remote names (`remote` reads it from the clone's path), so a rename is followed (HEY-706).
 * A remote that cannot be read, or that is not on GitHub, says nothing, and then the declared repository whose key (or name) the key is answers. Undefined when neither says: the caller may take the key for a name then, but never before
 * either was asked, since a name made from an alias would name a repository that does not exist.
 * @param key the clone's key or repository name, as `clones` lists it
 * @param path the clone's checkout directory, which its git remote is read from
 * @param options the declared code repositories and the remote reader
 * @param options.code the project's declared code repositories
 * @param options.remote reads the URL of the git remote at a path, undefined when it cannot
 */
export function repositoryOfClone(key: string, path: string, { code, remote }: Readonly<CloneRepositoryReads>): string | undefined {
  const url = remote(path);
  const named = url === undefined ? undefined : repositoryOfRemoteUrl(url);
  return named ?? (code.find((repository) => repository.key === key) ?? code.find((repository) => nameOf(repository.repo) === key))?.repo;
}

/**
 * `owner/name` of the GitHub repository a git remote URL (`https://github.com/o/n.git`, `git@github.com:o/n`) names, or undefined for another host's.
 * @param url the git remote URL to read
 */
export function repositoryOfRemoteUrl(url: string): string | undefined {
  return /github\.com[:/]([^/\s]+\/[^/\s]+?)(?:\.git)?\/?\s*$/i.exec(url.trim())?.[1];
}
