// @ts-check
/**
 * Linear's upkeep of tracker contract 1.11 (A11-535): count the issues against the plan's limit, list the closed ones, and archive one.
 *
 * LINEAR'S FREE PLAN HOLDS 250 ISSUES THAT ARE NOT ARCHIVED, of every state, completed and canceled included, and refuses every new issue past it with "usage limit exceeded". On 2026-12-05 the a11ign workspace held 274
 * and nothing could be filed. The board counts with `activeTicketCount`, archives a ticket some days after it closed with `closedTickets` and `archive`, and reports a workspace near or at the limit. Kept apart from
 * `linear.ts`, which is long already; the calls are `linear.ts`'s own, passed in as {@link LinearCalls}, as `tracker-writes.ts` does. Every value is a GraphQL variable, never written into a query's text.
 */
import type { ActiveCount, ClosedTicket } from "../../src/plugins/contracts/tracker.ts";
import type { TicketSource } from "../../src/plugins/contracts/tracker.types.ts";
import type { LinearCalls } from "./tracker-writes.ts";

/**
 * The issues Linear's free plan holds that are not archived, of every state. Linear's API serves no plan limit to read, so it is a constant: the a11ign workspace is on the free plan, and on 2026-12-05 Linear refused every
 * new issue with "usage limit exceeded" at 274 of them. A paid plan, or a second workspace, would make it a setting.
 */
export const FREE_PLAN_ISSUE_LIMIT = 250;

/** The issues the count reads a page: only their ids, so a page can be Linear's largest. */
const COUNT_PAGE = 250;
/**
 * The closed issues read a page, and the sub-issues and the relations each way read of each. Linear refuses a query past 10,000 complexity points, a nested page multiplying what it holds
 * (https://linear.app/developers/rate-limiting): these come to about 7,300.
 */
const CLOSED_PAGE = 50;
const CHILDREN_PAGE = 10;
const RELATIONS_PAGE = 20;
/** The most pages either read: past them the count reads as at least this many pages' worth, and the closed list stops. */
export const MOST_PAGES = 20;

/** The state types of an issue that is no longer open. */
const CLOSED_TYPES: readonly string[] = ["completed", "canceled", "duplicate"];
const CLOSED_LIST = JSON.stringify(CLOSED_TYPES).replaceAll(",", ", ");

/** The open sub-issues of an issue, which keep it from being archived: only whether there is one matters. */
const OPEN_CHILDREN = `children(first: ${CHILDREN_PAGE}, filter: { state: { type: { nin: ${CLOSED_LIST} } } }) { nodes { id } }`;

/** The issues related to an issue, both ways, with what tells whether each is open: Linear's relation filters cannot ask for the open ones only. */
const RELATED_ISSUE = "{ identifier archivedAt state { type } }";
const RELATIONS = `relations(first: ${RELATIONS_PAGE}) { nodes { relatedIssue ${RELATED_ISSUE} } pageInfo { hasNextPage } } inverseRelations(first: ${RELATIONS_PAGE}) { nodes { issue ${RELATED_ISSUE} } pageInfo { hasNextPage } }`;

/** A page as Linear answers it. */
type Page<T> = Readonly<{ nodes: readonly T[]; pageInfo: Readonly<{ hasNextPage: boolean; endCursor: string | null }> }>;

/** An issue at the other end of a relation. */
type Related = Readonly<{ identifier: string; archivedAt: string | null; state: Readonly<{ type: string }> }>;

/** One direction's page of an issue's relations. */
type Relations<T> = Readonly<{ nodes: readonly T[]; pageInfo: Readonly<{ hasNextPage: boolean }> }>;

/** A closed issue as the closed list reads it. */
type ClosedNode = Readonly<{
  identifier: string; completedAt: string | null; canceledAt: string | null; state?: Readonly<{ type: string }>; children: Readonly<{ nodes: readonly unknown[] }>;
  relations: Relations<Readonly<{ relatedIssue: Related }>>; inverseRelations: Relations<Readonly<{ issue: Related }>>;
}>;

/** Contract 1.11's upkeep of the Linear source, each made through `calls`. */
export const upkeepOf = (calls: LinearCalls): Required<Pick<TicketSource, "activeTicketCount" | "closedTickets" | "archive">> => ({
  activeTicketCount: () => activeIssueCount(calls),
  closedTickets: (closedBefore) => closedIssues(calls, closedBefore),
  archive: (identifier) => archiveIssue(calls, identifier),
});

/**
 * The issues Linear counts against the plan's limit, read through `calls`: every one not archived, which `issues` lists by default, whatever its state (contract 1.11). Read by id alone, a page of {@link COUNT_PAGE} at a
 * time; a workspace past {@link MOST_PAGES} pages reads as that many pages' worth, which is far past the limit.
 */
export async function activeIssueCount(calls: LinearCalls): Promise<ActiveCount> {
  const pages = await readPages<unknown>(calls, `query($after: String) { issues(first: ${COUNT_PAGE}, after: $after) { nodes { id } pageInfo { hasNextPage endCursor } } }`);
  const active = pages.nodes.length;
  return { active: pages.more ? Math.max(active, MOST_PAGES * COUNT_PAGE) : active, limit: FREE_PLAN_ISSUE_LIMIT };
}

/**
 * The completed, canceled and duplicate issues that are not archived and closed before `closedBefore` (ms), read through `calls`, each with its open sub-issues and open related issues counted (contract 1.11); a
 * duplicate reads as canceled. An issue with no time it closed is left out: it cannot be told old enough. At most {@link MOST_PAGES} pages are read; the rest are read at a later pass, once these are archived.
 */
export async function closedIssues(calls: LinearCalls, closedBefore: number): Promise<ClosedTicket[]> {
  const text = `query($after: String) { issues(first: ${CLOSED_PAGE}, after: $after, filter: { state: { type: { in: ${CLOSED_LIST} } } }) {
            nodes { identifier completedAt canceledAt state { type } ${OPEN_CHILDREN} ${RELATIONS} } pageInfo { hasNextPage endCursor } } }`;
  const { nodes } = await readPages<ClosedNode>(calls, text);
  return nodes.map(closedTicketOf).filter(({ closedAt }) => closedAt < closedBefore);
}

/** The contract's closed ticket of `node`. PURE. */
const closedTicketOf = (node: ClosedNode): ClosedTicket => ({
  key: node.identifier, closedAt: closedAtOf(node), openChildren: node.children.nodes.length, canceled: node.state?.type === "canceled" || node.state?.type === "duplicate", openRelated: openRelatedOf(node),
});

/** How many open, unarchived issues are related to `node` either way. One with more relations than a page counts as having one, since an open one may be among the unread. PURE. */
function openRelatedOf(node: ClosedNode): number {
  const { relations, inverseRelations } = node;
  const others = [...relations.nodes.map(({ relatedIssue }) => relatedIssue), ...inverseRelations.nodes.map(({ issue }) => issue)];
  const open = new Set(others.filter(({ archivedAt, state }) => archivedAt === null && !CLOSED_TYPES.includes(state.type)).map(({ identifier }) => identifier));
  const unread = relations.pageInfo.hasNextPage || inverseRelations.pageInfo.hasNextPage;
  return unread ? Math.max(1, open.size) : open.size;
}

/** Every node of `text`'s `issues`, read through `calls` a page at a time, at most {@link MOST_PAGES} pages, and whether a page was left unread. THROWS when Linear refuses. */
async function readPages<T>(calls: LinearCalls, text: string): Promise<Readonly<{ nodes: T[]; more: boolean }>> {
  const nodes: T[] = [];
  let page: Page<T> = { nodes: [], pageInfo: { hasNextPage: true, endCursor: null } };
  for (let read = 0; read < MOST_PAGES && page.pageInfo.hasNextPage; read += 1) {
    page = (await calls.query<{ issues: Page<T> }>(text, { after: page.pageInfo.endCursor })).issues;
    nodes.push(...page.nodes);
  }
  return { nodes, more: page.pageInfo.hasNextPage };
}

/** When the closed issue `node` closed (ms): completed, else canceled; NaN when Linear gives neither. PURE. */
const closedAtOf = (node: ClosedNode): number => Date.parse(node.completedAt ?? node.canceledAt ?? "");

/**
 * Archive `identifier` through `calls` (contract 1.11). An issue already archived is left as it is. THROWS for a key with no issue, and when Linear does not archive it: Linear can answer a mutation it did not carry out
 * with success false and no error, so the answer is read, not assumed.
 */
export async function archiveIssue(calls: LinearCalls, identifier: string): Promise<void> {
  const found = await calls.issue<{ id: string; archivedAt: string | null }>(identifier, "id archivedAt");
  if (found === null) throw calls.noSuchTicket(identifier);
  if (found.archivedAt !== null) return;
  const { issueArchive }: { issueArchive: { success: boolean } } = await calls.query("mutation($id: String!) { issueArchive(id: $id) { success } }", { id: found.id });
  if (!issueArchive.success) throw new Error(`Linear did not archive ${identifier}`);
}
