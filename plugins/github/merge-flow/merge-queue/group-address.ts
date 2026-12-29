import { pullOf } from "../../pulls/pull-feedback/pull-address.ts";

/**
 * The pull request's repository (`owner/name`) when `url` is a pull request and `groupCommit` a commit, else null: the read is not asked.
 * @param url the address of the pull request
 * @param groupCommit the commit of the merge group
 */
export function groupOf(url: string, groupCommit: string): string | null {
  const pull = pullOf(url);
  return pull === null || !/^[0-9a-f]{40}$/i.test(groupCommit) ? null : `${pull.owner}/${pull.repo}`;
}
