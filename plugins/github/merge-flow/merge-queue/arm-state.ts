import type { ArmState } from "./arm-state.types.ts";

const ARM_STATE_QUERY = "query($o:String!,$r:String!,$n:Int!){repository(owner:$o,name:$r){pullRequest(number:$n){id autoMergeRequest{enabledAt} mergeQueueEntry{state}}}}";
const DEQUEUE_MUTATION = "mutation($id:ID!){dequeuePullRequest(input:{id:$id}){mergeQueueEntry{state}}}";

export const armStateArguments = (repository: string, number: number): string[] => {
  const [owner, name] = repository.split("/", 2);
  return ["api", "graphql", "-f", `query=${ARM_STATE_QUERY}`, "-f", `o=${owner}`, "-f", `r=${name}`, "-F", `n=${number}`, "--jq", ".data.repository.pullRequest"];
};

/**
 * The arm state in the `text` that `gh` printed. THROWS when the answer is not a pull request.
 * @param text the text `gh` printed for the pull request
 */
export function armStateIn(text: string): ArmState {
  const state = JSON.parse(text) as ArmState | null;
  if (typeof state?.id !== "string") throw new TypeError("the pull request did not say whether it is armed");
  return state;
}

export const isDisarmed = ({ autoMergeRequest, mergeQueueEntry }: ArmState): boolean => !autoMergeRequest && !mergeQueueEntry;

/**
 * The calls that turn off, on pull request `number` of `repository` with node `id`, what is on: its `autoMergeRequest` and its `mergeQueueEntry`.
 * @param repository the repository, as owner/name
 * @param number the number of the pull request
 * @param state the arm state of the pull request
 * @param state.id the pull request's node id
 * @param state.autoMergeRequest set while auto-merge is on
 * @param state.mergeQueueEntry set while the pull request is in the merge queue
 */
export const disarmCalls = (repository: string, number: number, { id, autoMergeRequest, mergeQueueEntry }: ArmState): string[][] => [
  ...(autoMergeRequest ? [["pr", "merge", String(number), "--disable-auto", "--repo", repository]] : []),
  ...(mergeQueueEntry ? [["api", "graphql", "-f", `query=${DEQUEUE_MUTATION}`, "-f", `id=${id}`]] : []),
];
