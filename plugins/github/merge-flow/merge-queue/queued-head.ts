import type { AsyncGh } from "../../index.types.ts";
import { groupOf } from "./group-address.ts";

/**
 * The head the merge group at `groupCommit` was built from: its second parent, the pull request's commit that was merged in. Null for an address that is no pull request, a commit that is no commit, a refused read and a commit with one parent.
 * @param url the address of the pull request that was removed
 * @param groupCommit the commit of the merge group it was removed from
 * @param gh runs a `gh` call and resolves to its text
 */
export async function readQueuedHead(url: string, groupCommit: string, gh: AsyncGh): Promise<string | null> {
  const repository = groupOf(url, groupCommit);
  return repository === null ? null : secondParentOf(repository, groupCommit, gh);
}

/**
 * The second parent of `commit` of `repository`, read with `gh`, or null when the read is refused or the commit has one parent.
 * @param repository the repository, as `owner/name`
 * @param commit the commit whose second parent is read
 * @param gh runs a `gh` call and resolves to its text
 */
async function secondParentOf(repository: string, commit: string, gh: AsyncGh): Promise<string | null> {
  try {
    const head: unknown = JSON.parse(await gh(["api", `repos/${repository}/commits/${commit}`])).parents?.[1]?.sha;
    return typeof head === "string" ? head : null;
  } catch {
    return null;
  }
}
