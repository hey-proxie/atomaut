import type { DisarmSeat } from "../../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";
import type { PullDisarmArguments } from "./auto-merge-disarm.types.ts";

const DISARM_QUERY = "query($o:String!,$r:String!,$n:Int!){repository(owner:$o,name:$r)"
  + "{pullRequest(number:$n){id merged autoMergeRequest{enabledAt} mergeQueueEntry{state}}}}";

/**
 * A refused read THROWS, and an answer that is not the shape THROWS: the caller reads the seat back after the write, and "unread" must not look like "disarmed".
 *
 * @param args the pull request to read and the runner that asks GitHub
 * @param args.number the pull request's number in the repository
 * @param args.repo the repository as `owner/name`
 * @param args.run the runner that calls `gh` and returns its output
 */
export function readDisarmSeat({ number, repo, run }: PullDisarmArguments): DisarmSeat {
  const [owner, name] = repo.split("/", 2);
  const pr = JSON.parse(run(["api", "graphql", "-f", `query=${DISARM_QUERY}`, "-f", `o=${owner}`, "-f", `r=${name}`,
    "-F", `n=${number}`, "--jq", ".data.repository.pullRequest"]));
  if (!pr || typeof pr.id !== "string" || typeof pr.merged !== "boolean") throw new Error("the read answered no pull request");
  return { id: pr.id, merged: pr.merged, armed: pr.autoMergeRequest !== null && pr.autoMergeRequest !== undefined, queued: pr.mergeQueueEntry !== null && pr.mergeQueueEntry !== undefined };
}

/**
 * Its exit is NOT the evidence: `gh pr merge --disable-auto` may exit 0 and leave the request on, so a caller reads the seat
 * back after it. A refused write THROWS, and the caller decides what the throw means.
 *
 * @param args the pull request to disarm and the runner that asks GitHub
 * @param args.number the pull request's number in the repository
 * @param args.repo the repository as `owner/name`
 * @param args.run the runner that calls `gh` and returns its output
 */
export function disableAutoMergeOf({ number, repo, run }: PullDisarmArguments): void {
  run(["pr", "merge", number, "--repo", repo, "--disable-auto"]);
}
