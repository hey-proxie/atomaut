import type { PullSnapshots } from "./pull-snapshot.types.ts";

/**
 * THE ADDRESSES OF THE OPEN PULL REQUESTS OF `repository`, or `null` for "could not ask": a repository that cannot be read, and a list the snapshot read in part (more were open than its pages held).
 * `null` is never "nothing is open": a caller that refuses on an open pull request must not read a failed read as an empty list. Each address is the one GitHub gives the pull request: a repository that was transferred is still
 * asked for under the name the clone has it by, and an address built from that name is not the pull request's own. One that GitHub gave none is built from `repository`.
 * It reads the repository's snapshot and asks GitHub for nothing; row mode keeps its own reader of this list apart on purpose.
 * @param repository the repository, as owner/name
 * @param snapshots the snapshot reads of the repositories
 */
export async function openPullUrlsOf(repository: string, snapshots: PullSnapshots): Promise<string[] | null> {
  const snapshot = await snapshots.snapshot(repository);
  if (snapshot === null || !snapshot.complete) return null;
  return snapshot.pulls.entries().map(([number, node]) => (typeof node.url === "string" ? node.url : `https://github.com/${repository}/pull/${number}`)).toArray();
}
