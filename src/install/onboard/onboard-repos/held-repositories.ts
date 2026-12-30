/** What the host file already holds: its clones, the keys they are under, and the rows that keep them. */
import { resolve } from "node:path";

import type { HostRepository } from "../../../plugins/contracts/code-host/repository-picking.types.ts";
import type { Held, HeldRepository, Row } from "../onboard-repos.types.ts";
import type { Checkout, Surroundings } from "../onboard-surroundings.types.ts";
import { isSame } from "./repository-words.ts";

export const KEPT = "kept: already in the host file";

/**
 * The host file's clones with their paths made absolute.
 * @param clones the host file's clones, each name with its path
 * @param surroundings the picker's reads, and the home folder that paths are written with
 */
export const heldOf = (clones: Held, surroundings: Surroundings): Held => Object.fromEntries(Object.entries(clones).map(([name, path]) => [name, resolve(surroundings.expanded(path))]));

/**
 * The key the host file holds the checkout at `path` under, or undefined.
 * @param held the host file's clones, by name
 * @param path the checkout's path
 */
export const keyAt = (held: Held, path: string): string | undefined => Object.entries(held).find(([, heldPath]) => heldPath === path)?.[0];

/**
 * Where the host file holds the repository of `checkout` under its name when that is not the checkout's own path, else undefined: the host file's path is kept (onboard's keep rule).
 * @param checkout a main checkout the scan found
 * @param checkout.repository the repository the checkout is of
 * @param checkout.path where the checkout is
 * @param held the host file's clones, by name
 */
export const heldElsewhere = ({ repository, path }: Checkout, held: Held): string | undefined => (keyAt(held, path) === undefined ? held[repository.name] : undefined);

/**
 * The key the host file holds `repository` under: the entry whose checkout is of it, else the entry named as it is.
 * @param repository the code host's repository
 * @param heldRepos the host file's clones as repositories
 */
export function heldKeyOf(repository: HostRepository, heldRepos: readonly HeldRepository[]): string | undefined {
  return heldRepos.find((entry) => entry.repository !== null && isSame(entry.repository.fullName, repository.fullName))?.key ?? heldRepos.find((entry) => entry.key === repository.name && entry.repository === null)?.key;
}

/**
 * The host file's own entries that no row speaks for: onboard never removes one, so the summary says each is kept.
 * @param rows the rows the summary already lists
 * @param held the host file's clones, by name
 * @param surroundings the picker's reads of the checkouts and their paths
 */
export function keptRows(rows: readonly Row[], held: Held, surroundings: Surroundings): Row[] {
  return heldRepositories(held, surroundings).filter(({ key }) => rows.every(({ name }) => name !== key))
    .map(({ key, path, repository }): Row => ({ name: key, path, fullName: repository?.fullName ?? null, ok: true, how: KEPT, picked: false }));
}

/**
 * The held entries as repositories: by the checkout at their path, else by their key naming a repository the code host lists.
 * @param held the host file's clones, by name
 * @param surroundings the picker's reads of the checkouts and their paths
 */
export function heldRepositories(held: Held, surroundings: Surroundings): HeldRepository[] {
  return Object.entries(held).map(([key, path]) => ({ key, path, repository: surroundings.repositoryOf(path) }));
}
