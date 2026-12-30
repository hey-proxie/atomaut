/** The read of one issue's node, presented. */

import { presentFields } from "../../present-fields.ts";
import type { CountedNodes, IssueAnswer, IssueNode, ProjectItemNode, Repository, TimelineNode } from "../adapter.types.ts";

/** One item, with what `TicketItem` carries: the labels, the board Status, its relations and the tail of its timeline. */
export const ITEM_QUERY = `
  query($owner: String!, $name: String!, $number: Int!) {
    repository(owner: $owner, name: $name) {
      issue(number: $number) {
        number title body state createdAt author { login }
        labels(first: 100) { nodes { name } }
        projectItems(first: 10) { nodes { project { number } fieldValueByName(name: "Status") { ... on ProjectV2ItemFieldSingleSelectValue { name } } } }
        parent { number repository { nameWithOwner } }
        subIssues(first: 50) { nodes { number repository { nameWithOwner } } }
        blockedBy(first: 50) { nodes { number state repository { nameWithOwner } } }
        closedByPullRequestsReferences(first: 10) { nodes { number repository { nameWithOwner } } }
        timelineItems(last: 30, itemTypes: [LABELED_EVENT, UNLABELED_EVENT, ISSUE_COMMENT]) {
          nodes {
            __typename
            ... on LabeledEvent { createdAt actor { login } label { name } }
            ... on UnlabeledEvent { createdAt actor { login } label { name } }
            ... on IssueComment { createdAt author { login } body }
          }
        }
      }
    }
  }
`;

/**
 * The raw issue node, or `null` when the read was refused, carried errors or named no such issue.
 * @param repository the repository the issue is in
 * @param id the issue's number
 */
export function readNode(repository: Repository, id: number): IssueNode | null {
  try {
    return issueNodeIn(JSON.parse(repository.run(["api", "graphql", "-f", `query=${ITEM_QUERY}`, "-F", `owner=${repository.owner}`, "-F", `name=${repository.name}`, "-F", `number=${id}`])), id);
  } catch {
    return null;
  }
}

/** The issue `id` in the parsed answer `parsed`, or `null` when the answer carried errors or named another issue. */
function issueNodeIn(parsed: IssueAnswer | null, id: number): IssueNode | null {
  const issue = parsed?.errors ? null : parsed?.data?.repository?.issue;
  return issue !== null && typeof issue === "object" && issue.number === id ? presentedIssue(issue) : null;
}

/** `issue` with its own fields, and those of each of its project items and timeline events, presented. A list the answer does not carry stays absent. */
function presentedIssue(issue: IssueNode): IssueNode {
  const answered = presentFields<IssueNode>(issue);
  return {
    ...answered,
    ...(answered.projectItems !== undefined && { projectItems: presentedList<ProjectItemNode>(answered.projectItems) }),
    ...(answered.timelineItems !== undefined && { timelineItems: presentedList<TimelineNode>(answered.timelineItems) }),
  };
}

/** `list` with each of its nodes presented; one that carries no nodes is answered as it is. */
function presentedList<Node>(list: CountedNodes<Node>): CountedNodes<Node> {
  return Array.isArray(list.nodes) ? { ...list, nodes: list.nodes.map((node) => presentFields<Node>(node)) } : list;
}
