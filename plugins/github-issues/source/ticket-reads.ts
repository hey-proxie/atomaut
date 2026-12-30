import type { TicketSource } from "../../../src/plugins/contracts/tracker.types.ts";
import type { Blocker, PullState, TicketComments } from "../../../src/plugins/contracts/tracker-records.types.ts";
import type { IssueJson } from "../index.types.ts";
import { attachmentIn, CLAIM_PREFIX, fetchComments, fetchEachIssue, fetchLinkedPulls, ownRepositoryPath } from "../issues.ts";
import { branchOf, keyOf } from "../mapping.ts";
import { currentState } from "../moves.ts";
import type { Scope } from "./scope.types.ts";

export function pullStatesOperation(scope: Scope): NonNullable<Required<TicketSource>["pullStates"]> {
  return (keys) => scope.fetchByKey(keys, async (issue): Promise<Readonly<Record<string, PullState>>> => {
    const linked = await fetchLinkedPulls(scope.at.client, issue);
    return linked.pulls;
  });
}

export function blockersOperation(scope: Scope): NonNullable<Required<TicketSource>["blockers"]> {
  return (keys) => scope.fetchByKey(keys, async (issue) => {
    const blockers = await scope.fetchBlockedBy(issue.number);
    return Promise.all(blockers.map((blocker) => fetchBlocker(scope, blocker)));
  });
}

export function projectSummariesOperation(scope: Scope): Required<TicketSource>["projectSummaries"] {
  return async (keys) => {
    const issues = await fetchEachIssue(scope.at, keys, scope.numberFor);
    return new Map([...issues].flatMap(([key, issue]) => (issue.milestone === null ? [] : [[key, issue.milestone.description] as const])));
  };
}

export function readCommentsOperation(scope: Scope): Required<TicketSource>["readComments"] {
  return async (key): Promise<TicketComments> => {
    const issue = await scope.issueOf(key);
    const fetched = await fetchComments(scope.at, issue.number);
    const comments = fetched.filter((comment) => attachmentIn(comment) === null && !(comment.body ?? "").startsWith(CLAIM_PREFIX));
    return { comments: comments.map((comment) => ({ author: comment.user?.login ?? "unknown", createdAt: comment.created_at, body: comment.body ?? "" })), complete: true };
  };
}

/**
 * A blocker as the board reads it: an issue of this repository by its key and branch, and one of another repository by its address.
 * @param scope the repository's shared reads and writes
 * @param issue the blocking issue
 */
async function fetchBlocker(scope: Scope, issue: IssueJson): Promise<Blocker> {
  const state = currentState(issue);
  const { pulls, titles } = await fetchLinkedPulls(scope.at.client, issue);
  if (ownRepositoryPath(issue) !== scope.base) return { key: issue.html_url, state: state.type, status: state.name, pulls, titles };
  return { key: keyOf(scope.at.prefix, issue.number), state: state.type, status: state.name, branch: branchOf(scope.at.prefix, issue.number), pulls, titles };
}
