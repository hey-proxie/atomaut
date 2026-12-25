import type { QueueEjection, RowsRun } from "../../../../src/plugins/contracts/code-host-rows.ts";

/** A pull request node as the armed query returns it. */
export type ArmedNode = { merged?: boolean; autoMergeRequest?: unknown; mergeQueueEntry?: unknown } | null;

/**
 * The armed query is GraphQL rather than REST, because `mergeQueueEntry` exists on neither the REST pull request nor `gh pr view --json`: a REST read cannot see the queued state.
 */
export const ARMED_QUERY ="query($o:String!,$r:String!,$n:Int!){repository(owner:$o,name:$r)"
  + "{pullRequest(number:$n){merged autoMergeRequest{enabledAt} mergeQueueEntry{state}}}}";

/**
 * PURE. WHICH of the three states it is in, or `null` when nobody has armed it. The order is most-advanced-first, so a pull request that is both merged and carries a stale entry reads as merged.
 * Never a default: {@link armedFromApi} decides, and this only names what it decided.
 * @param pr the pull request's node in the armed query, or null
 */
export function armedReason(pr: ArmedNode): string | null {
  if (!armedFromApi(pr)) return null;
  if (pr?.merged === true) return "it is already merged";
  if (pr?.mergeQueueEntry !== null && pr?.mergeQueueEntry !== undefined) return "it is already queued to merge";
  return "auto-merge is already enabled on it";
}

/**
 * PURE. Is this pull request armed, given what the API said about it? Split from the read so the three-state rule is testable without a network.
 * A pull request is armed while auto-merge is pending, once it is merged, and while it sits in the merge queue after leaving auto-merge. This is the one place that decides it, since a read that did not call it let the arming doors disagree.
 * @param pr the pull request's node in the armed query, or null
 */
export function armedFromApi(pr: ArmedNode): boolean {
  if (!pr) return false;
  return pr.merged === true || (pr.autoMergeRequest !== null && pr.autoMergeRequest !== undefined) || (pr.mergeQueueEntry !== null && pr.mergeQueueEntry !== undefined);
}

/**
 * The armed query's node for one pull request, read through `run`. THROWS when the read is refused or the answer is not JSON. The query runs through the caller's runner, so this module names no `gh` and spawns nothing.
 * @param ask the pull request to read, and the runner that makes the read
 * @param ask.number the pull request's number
 * @param ask.repo the repository, as `owner/name`
 * @param ask.run the runner the caller hands the read to
 */
export function armedNodeOf({ number, repo, run }: { number: string | number; repo: string; run: RowsRun }): ArmedNode {
  return JSON.parse(run(armedQueryArgs({ number, repo })));
}

/**
 * The `gh` arguments that ask {@link ARMED_QUERY} about one pull request, split out so every caller asks the identical question.
 * @param ask the pull request to ask about
 * @param ask.number the pull request's number
 * @param ask.repo the repository, as `owner/name`
 */
export function armedQueryArgs({ number, repo }: { number: string | number; repo: string }): string[] {
  const [owner, name] = String(repo).split("/", 2);
  return ["api", "graphql", "-f", `query=${ARMED_QUERY}`, "-f", `o=${owner}`, "-f", `r=${name}`,
    "-F", `n=${number}`, "--jq", ".data.repository.pullRequest"];
}

/**
 * ARMED AND THEN EJECTED IS NOT "NEVER ARMED" (#3019), and {@link armedFromApi} cannot tell them apart. Measured 2026-10-02 on `a11ign/agent-org#16` and `#17`: both green and approved, `mergeQueueEntry` null, and
 * both `added_to_merge_queue` and then `removed_from_merge_queue` with `reason: "failed_checks"` because the `merge_group` run was red. Re-arming without a push re-enters the queue and fails the same way.
 * The timeline decides "since", not a clock: the nodes come back chronologically, so a commit or a force-push AFTER the removal is a push since. A manual dequeue (any other `reason`) is somebody's
 * decision and stays whatever it is. LAST 10, NOT ALL: a window holding no queue event is a pull request pushed to since, or never queued, and both read as "not ejected".
 */
const QUEUE_AND_PUSH_ITEMS = "[ADDED_TO_MERGE_QUEUE_EVENT,REMOVED_FROM_MERGE_QUEUE_EVENT,"
  + "HEAD_REF_FORCE_PUSHED_EVENT,PULL_REQUEST_COMMIT]";
const EJECTION_WINDOW = 10;

/** HEY-305: what a person's hold is read from, in a connection of its own: {@link queueEjectionOf} reads every node of the other one that is not a queue event as a push. */
const HOLD_ITEMS = "[CONVERT_TO_DRAFT_EVENT,READY_FOR_REVIEW_EVENT,ADDED_TO_MERGE_QUEUE_EVENT,REMOVED_FROM_MERGE_QUEUE_EVENT,"
  + "PULL_REQUEST_COMMIT,HEAD_REF_FORCE_PUSHED_EVENT,PULL_REQUEST_REVIEW]";
const HOLD_WINDOW = 100;

const HOLD_EVENTS = `holdEvents:timelineItems(last:${HOLD_WINDOW},itemTypes:${HOLD_ITEMS}){nodes{__typename `
  + "... on ConvertToDraftEvent{createdAt actor{login}} ... on ReadyForReviewEvent{createdAt actor{login}} ... on AddedToMergeQueueEvent{createdAt actor{login}} "
  + "... on RemovedFromMergeQueueEvent{createdAt reason actor{login}} ... on PullRequestReview{state commit{oid}}}}";

export const EJECTION_QUERY = "query($o:String!,$r:String!,$n:Int!){repository(owner:$o,name:$r)"
  + `{pullRequest(number:$n){headRefOid mergeQueueEntry{state} timelineItems(last:${EJECTION_WINDOW},itemTypes:${QUEUE_AND_PUSH_ITEMS})`
  + "{nodes{__typename ... on AddedToMergeQueueEvent{createdAt} "
  + `... on RemovedFromMergeQueueEvent{createdAt reason}}} ${HOLD_EVENTS}}}}`;

const QUEUE_EVENTS = new Set(["AddedToMergeQueueEvent", "RemovedFromMergeQueueEvent"]);

/**
 * The merge queue's history of one pull request, read through `run`: `null` when the answer carries none. THROWS when the read is refused or the answer is not JSON.
 * @param ask the pull request to read, and the runner that makes the read
 * @param ask.number the pull request's number
 * @param ask.repo the repository, as `owner/name`
 * @param ask.run the runner the caller hands the read to
 */
export function readQueueEjection({ number, repo, run }: { number: string | number; repo: string; run: RowsRun }): QueueEjection | null {
  return queueEjectionOf(JSON.parse(run(ejectionQueryArgs({ number, repo }))));
}

/**
 * PURE. Was this pull request ejected from the merge queue for a failed queue run, with its head unmoved since? `null` is "the API did not say" (no `timelineItems.nodes` array), and it is NEVER
 * `{ ejected: false }`: a refused read must send no order, not a false all-clear. A pull request that is IN the queue now is armed, so it is not ejected whatever the history says.
 * @param pr the pull request's queue and timeline read, or null when there is none
 */
export function queueEjectionOf(pr: PullTimeline | null): QueueEjection | null {
  const nodes: any = pr?.timelineItems?.nodes;
  if (!Array.isArray(nodes)) return null;
  const events: any = pr?.holdEvents?.nodes;
  const ejection = ejectionIn(pr, nodes);
  return Array.isArray(events) && typeof pr?.headRefOid === "string" ? { ...ejection, holdEvents: { head: pr.headRefOid, events } } : ejection;
}

type PullTimeline = { mergeQueueEntry?: unknown; timelineItems?: { nodes?: unknown }; headRefOid?: unknown; holdEvents?: { nodes?: unknown } };

/** PURE. The ejection alone, from the queue and push events `nodes` of `pr`. */
function ejectionIn(pr: PullTimeline | null, nodes: any[]): QueueEjection {
  const notEjected = { ejected: false, removedAt: null };
  if (pr?.mergeQueueEntry !== null && pr?.mergeQueueEntry !== undefined) return notEjected;
  const lastQueueAt = nodes.map((n) => QUEUE_EVENTS.has(n?.__typename)).lastIndexOf(true);
  const last = nodes[lastQueueAt];
  if (last?.__typename !== "RemovedFromMergeQueueEvent" || last.reason !== "failed_checks") return notEjected;
  const isPushedSince = lastQueueAt < nodes.length - 1;
  return isPushedSince ? notEjected : { ejected: true, removedAt: String(last.createdAt ?? "") || null };
}

/**
 * The `gh` arguments that ask {@link EJECTION_QUERY} about one pull request: {@link armedQueryArgs}'s shape, for the same reason.
 * @param ask the pull request to ask about
 * @param ask.number the pull request's number
 * @param ask.repo the repository, as `owner/name`
 */
export function ejectionQueryArgs({ number, repo }: { number: string | number; repo: string }): string[] {
  const [owner, name] = String(repo).split("/", 2);
  return ["api", "graphql", "-f", `query=${EJECTION_QUERY}`, "-f", `o=${owner}`, "-f", `r=${name}`,
    "-F", `n=${number}`, "--jq", ".data.repository.pullRequest"];
}
