/** Which commit a tag or sha names and what its one parent is, and which commit a release in the window is placed at. */
import { rows } from "../../plugins/rows.ts";
import type { CommitRead, ResolveCommitOptions } from "../github-readers.types.ts";
import { attempt, ghText } from "../read-budget.ts";

export const SHA_LENGTH = 40;

/**
 * The ONE parent of every commit this process has read, keyed `repo@sha` (a commit's parents never change, so it is never stale): `null` for a commit with none or with two.
 * Filled by the call that resolves a release's commit, which already carries the parents, so knowing them costs no read of its own (a11ign/a11ign#3910).
 * @type {Map<string, string | null>}
 */
const onlyParents: Map<string, string | null> = new Map();

/**
 * @param repository the `owner/name` of the repository
 * @param ref the tag or sha to resolve
 * @returns the commit a tag or sha names; `null` when GitHub does not know it
 */
export const commitOf = (repository: string, ref: string): string | null => readCommit(repository, ref)?.sha ?? null;

/**
 * @param repository the `owner/name` of the repository
 * @param ref the tag or sha to resolve
 * @returns the commit a tag or sha names with its parent; `null` when GitHub does not know it
 */
function readCommit(repository: string, ref: string): CommitRead | null {
  const answer = attempt(() => rows().commitAndParentsTextOf({ repo: repository, ref, run: ghText }).trim());
  const [sha, parents = ""] = answer === null ? [] : answer.split(" ");
  if (sha === undefined || sha.length !== SHA_LENGTH) return null;
  const parent = parents.length === SHA_LENGTH ? parents : null;
  onlyParents.set(`${repository}@${sha}`, parent);
  return { sha, parent };
}

/**
 * @param repository the `owner/name` of the repository
 * @param commit the commit whose parent is wanted
 * @returns its only parent, `null` when it has none or two, or it could not be read
 */
export function parentOf(repository: string, commit: string): string | null {
  const key = `${repository}@${commit}`;
  return onlyParents.has(key) ? onlyParents.get(key) ?? null : readCommit(repository, commit)?.parent ?? null;
}

/**
 * A release's commit, resolved only for a release inside the window: one older cannot contain a change merged in it, and asking for every tag of a
 * long-lived package is hundreds of calls for nothing. `null` for an older one, and for one no lookup can place. `lookups` run in order and stop at the
 * first answer, so a costlier read is only made for a release the cheaper ones could not place.
 * @param release @returns {string | null}
 * @param release.publishedAt the string
 * @param release.since the string
 * @param release.known the string
 * @param release.lookups `lookups` run in order and stop at the first answer, so a costlier read is only made for a release the cheaper ones could not place.
 */
export function resolveCommit({ publishedAt, since, known, lookups }: ResolveCommitOptions): string | null {
  if (known) return known;
  if (publishedAt === undefined || Date.parse(publishedAt) < Date.parse(since)) return null;
  for (const lookup of lookups) {
    const commit = lookup();
    if (commit !== null) return commit;
  }
  return null;
}
