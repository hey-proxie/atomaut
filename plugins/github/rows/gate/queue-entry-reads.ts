/** This file spawns nothing: the GitHub plugin is the one place a `gh` call shape may live, which `gh-call-ratchet.test.ts` enforces. */
import type { QueueEntry } from "../../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";
import type { DequeueArguments, MergeGroupRunCountArguments, QueueEntriesArguments, QueueEntryNode } from "./queue-entry-reads.types.ts";

const ENTRIES_QUERY = "query($o:String!,$r:String!,$b:String!){repository(owner:$o,name:$r){mergeQueue(branch:$b){entries(first:100){nodes{state enqueuedAt position headCommit{oid} pullRequest{number id}}}}}}";
const DEQUEUE_MUTATION = "mutation($id:ID!){dequeuePullRequest(input:{id:$id}){mergeQueueEntry{state}}}";

/**
 * THE ENTRIES OF `branch`'s MERGE QUEUE, in one GraphQL read. A repository with no queue for the branch (`mergeQueue: null`) is a THROW, not an empty queue: the detector's flag is on
 * for a repository that has one, so its absence is a fault to name and never a quiet "nothing queued".
 * @param args the queue to read: its repository, branch and runner
 * @param args.repo the repository, as owner/name
 * @param args.branch the branch whose queue is read
 * @param args.run runs `gh` with the arguments and answers what it printed
 */
export function queueEntriesOf({ repo, branch, run }: QueueEntriesArguments): QueueEntry[] {
  const [owner, name] = repo.split("/", 2);
  const answer = JSON.parse(run(["api", "graphql", "-f", `query=${ENTRIES_QUERY}`, "-f", `o=${owner}`, "-f", `r=${name}`, "-f", `b=${branch}`]));
  const queue = answer?.data?.repository?.mergeQueue;
  if (queue === null || queue === undefined) throw new Error(`${repo} has no merge queue for ${branch}, or the answer did not carry one`);
  const nodes = queue.entries?.nodes;
  if (!Array.isArray(nodes)) throw new TypeError("the merge queue's entries are not a list");
  return nodes.map((node) => queueEntryOf(node));
}

function queueEntryOf(node: QueueEntryNode): QueueEntry {
  if (typeof node?.state !== "string" || typeof node?.enqueuedAt !== "string" || !Number.isSafeInteger(node?.position)) throw new TypeError("a merge-queue entry carries no state, enqueuedAt or position");
  return {
    state: node.state, enqueuedAt: node.enqueuedAt, position: Number(node.position),
    headSha: typeof node.headCommit?.oid === "string" ? node.headCommit.oid : null,
    pull: Number.isSafeInteger(node.pullRequest?.number) ? Number(node.pullRequest?.number) : null,
    pullId: typeof node.pullRequest?.id === "string" ? node.pullRequest.id : null,
  };
}

/**
 * HOW MANY WORKFLOW RUNS EXIST FOR THE `merge_group` EVENT ON `sha`: one REST read of `total_count`, so a group with many runs costs no more than one with none. A count that is not a
 * whole number is a THROW, since a failed read must not look like a group with no runs. This is the RUNS, not the webhook feed, so it holds while `events.source` is `poll`.
 * @param args the group to count: its repository, commit and runner
 * @param args.repo the repository, as owner/name
 * @param args.sha the commit the merge group is built on
 * @param args.run runs `gh` with the arguments and answers what it printed
 */
export function mergeGroupRunCountOf({ repo, sha, run }: MergeGroupRunCountArguments): number {
  const printed = run(["api", `repos/${repo}/actions/runs?event=merge_group&head_sha=${sha}&per_page=1`, "--jq", ".total_count"]).trim();
  if (!/^\d+$/.test(printed)) throw new Error(`the runs of ${sha.slice(0, 12)} did not answer a count: ${printed.slice(0, 80)}`);
  return Number(printed);
}

/**
 * REMOVE a pull request from the merge queue by its node id. GraphQL carries a refusal in the body of an answer that `gh` may still print as a success, so an answer with `errors`
 * is a throw, as is one that is not JSON. `gh pr merge --disable-auto` is NOT this: it is documented to change nothing on a pull request that is already merging (`pr-hold.ts`).
 * @param args the pull request to remove: its node id and runner
 * @param args.pullId the pull request's node id, which the mutation takes (not the queue entry's)
 * @param args.run runs `gh` with the arguments and answers what it printed
 */
export function dequeuePullRequestOf({ pullId, run }: DequeueArguments): void {
  const answer = JSON.parse(run(["api", "graphql", "-f", `query=${DEQUEUE_MUTATION}`, "-f", `id=${pullId}`]));
  if (Array.isArray(answer?.errors) && answer.errors.length > 0) throw new Error(`the dequeue was refused: ${String(answer.errors[0]?.message ?? "no message").slice(0, 160)}`);
}
