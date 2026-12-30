/**
 * The fields the board reads of a ticket and the Ticket it builds of them: the read of one ticket, the batched reads of its state, project summary and text, and the update of its text.
 */
import type { ChangedTicket } from "../../../src/plugins/contracts/tracker/reads.types.ts";
import type { ScopePage, Ticket, TicketLabel, TicketText } from "../../../src/plugins/contracts/tracker-records.types.ts";
import { eachIssue, issue, noSuchTicket, query } from "../calls/graphql-requests.ts";
import type { Client } from "../index.types.ts";
import type { Attachments, ChangedPage, Connection, IssueId, IssueNode, IssueUpdated, ProjectSummaryFields, StateTypeFields, TextFields, TextUpdate, Upload } from "./ticket-fields.types.ts";

export const UPLOAD_ORIGIN = "https://uploads.linear.app/";

/** A ticket's attachments: Linear's first page of 50, read the same way for the board's list and for a worker's download. */
export const ATTACHMENTS = "attachments(first: 50) { nodes { url title } }";
/**
 * A ticket's open sub-issues, by key: Linear's first page of 50, filtered by state type as the Pick list is, so a sub-issue finished, canceled or
 * a duplicate does not count and an epic whose parts are all done reads as an ordinary ticket. Read with the list, in the same request.
 */
const OPEN_CHILDREN = 'children(first: 50, filter: { state: { type: { nin: ["completed", "canceled", "duplicate"] } } }) { nodes { identifier } }';
/**
 * A ticket's labels, each with the label group above it (Linear's parent label), so the Pick view can make a filter row of each group: Linear's
 * first page of 50, which no ticket comes near. Read with the list, in the same request. Only a group's name is read, as only its name is shown.
 */
const LABELS = "labels(first: 50) { nodes { name parent { name } } }";
export const ISSUE_FIELDS = `identifier title description updatedAt url branchName priority state { name position type } team { key } project { name summary: description } assignee { id name } parent { identifier } ${OPEN_CHILDREN} ${ATTACHMENTS} ${LABELS}`;

/**
 * The attachments that are uploads, as Linear lists them beside a ticket's description; a link to elsewhere, such as a pull request, is left out.
 * Anchored at the upload origin, because every download carries the key: a link that only mentions an upload goes somewhere else. PURE.
 * @param node the ticket's attachments, as Linear lists them
 */
export const uploadsIn = (node: Attachments): Upload[] => (node.attachments?.nodes ?? []).filter(({ url }) => url.startsWith(UPLOAD_ORIGIN));

/** A page of tickets as the board reads it: the tickets, and the cursor of the next page or null.
 * @param issues the page of tickets, as Linear answers it
 */
export const pageOf = (issues: Connection): ScopePage => ({ tickets: issues.nodes.map(toTicket), next: issues.pageInfo.hasNextPage ? issues.pageInfo.endCursor : null });

/**
 * Linear's GitHub integration links each pull request to the ticket, because the worker's branch is the ticket's branchName.
 * @param node the ticket, as Linear answers it
 */
export function toTicket(node: IssueNode): Ticket {
  return Object.freeze({
    key: node.identifier, title: node.title, description: node.description ?? "", updatedAt: node.updatedAt, ...(node.createdAt !== undefined && { createdAt: node.createdAt }), url: node.url, branch: node.branchName,
    status: node.state.name, statusType: node.state.type, statusOrder: node.state.position, team: node.team.key, project: node.project?.name ?? null, projectSummary: node.project?.summary ?? undefined, priority: node.priority,
    assignee: node.assignee ?? undefined, parent: node.parent?.identifier ?? null,
    children: (node.children?.nodes ?? []).map(({ identifier }) => identifier),
    uploads: uploadsIn(node).map(({ title }) => title),
    labels: (node.labels?.nodes ?? []).map(({ name, parent }): TicketLabel => Object.freeze({ name, group: parent?.name ?? null })),
  });
}

export async function updateTicketTextOf(client: Client, identifier: string, text: Readonly<TextUpdate>): Promise<void> {
  const found = await issue<IssueId>(client, identifier, "id");
  if (found === null) throw noSuchTicket(identifier);
  const { issueUpdate }: IssueUpdated = await query(client,
    "mutation($id: String!, $input: IssueUpdateInput!) { issueUpdate(id: $id, input: $input) { success } }", { id: found.id, input: text });
  if (!issueUpdate.success) throw new Error(`Linear did not update the text of ${identifier}`);
}

/** Pages of the changed tickets' read, which carries only the key and the time. */
const CHANGED_PAGE = 250;

/**
 * The key and `updatedAt` of every ticket updated at or after `since`, archived ones included, a page of {@link CHANGED_PAGE} at a time to the end.
 * @param client the Linear client
 * @param since the ISO time the tickets were updated at or after
 * @param after the cursor of the page to read, null for the first
 */
export async function changedSinceOf(client: Client, since: string, after: string | null): Promise<ChangedTicket[]> {
  const text = `query($since: DateTimeOrDuration!, $after: String) { issues(first: ${CHANGED_PAGE}, after: $after, includeArchived: true, filter: { updatedAt: { gte: $since } }) { nodes { identifier updatedAt } pageInfo { hasNextPage endCursor } } }`;
  const { issues }: ChangedPage = await query(client, text, { since, after });
  const changed = issues.nodes.map(({ identifier, updatedAt }) => ({ key: identifier, updatedAt }));
  return issues.pageInfo.hasNextPage ? [...changed, ...(await changedSinceOf(client, since, issues.pageInfo.endCursor))] : changed;
}

/** Each key's description, `updatedAt` and priority, in the batched requests `stateTypes` uses.
 * @param client the Linear client
 * @param keys the keys of the tickets to read
 */
export async function textsOf(client: Client, keys: readonly string[]): Promise<ReadonlyMap<string, TicketText>> {
  const found = await eachIssue<TextFields>(client, keys, "description updatedAt priority");
  return new Map([...found].map(([key, node]): [string, TicketText] => [key, { description: node.description ?? "", updatedAt: node.updatedAt, priority: node.priority }]));
}

export async function readTicket(client: Client, identifier: string): Promise<Ticket | null> {
  const found = await issue<IssueNode>(client, identifier, ISSUE_FIELDS);
  return found === null ? null : toTicket(found);
}

export async function stateTypesOf(client: Client, keys: readonly string[]): Promise<Map<string, string>> {
  const found = await eachIssue<StateTypeFields>(client, keys, "state { type }");
  return new Map([...found].map(([key, node]) => [key, node.state.type]));
}

export async function projectSummariesOf(client: Client, keys: readonly string[]): Promise<Map<string, string | null>> {
  const found = await eachIssue<ProjectSummaryFields>(client, keys, "project { summary: description }");
  return new Map([...found].flatMap(([key, node]) => (node.project === null ? [] : [[key, node.project.summary] as const])));
}
