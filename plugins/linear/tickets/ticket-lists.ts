/**
 * The lists of tickets the board reads: the Pick view's list, a person's or a label's, and the search, each with the query text it is read with.
 */
import type { ScopePage, SearchOptions, Ticket } from "../../../src/plugins/contracts/tracker-records.types.ts";
import type { PickScope } from "../../../src/ticket-mode/settings/index.types.ts";
import { issue, PAGE, query, TICKET_KEY } from "../calls/graphql-requests.ts";
import type { Client } from "../index.types.ts";
import { OPEN } from "../setup.ts";
import { ISSUE_FIELDS, pageOf, toTicket } from "./ticket-fields.ts";
import type { IssueNode } from "./ticket-fields.types.ts";
import type { AssignedIssuesData, IssuesData, PickPageRequest, PickQuery, ScopedQuery, SearchData } from "./ticket-lists.types.ts";

export async function assignedTickets(client: Client, pick: PickScope): Promise<Ticket[]> {
  const list = pickQuery(pick);
  const tickets: Ticket[] = [];
  let after: string | null = null;
  do {
    after = await collectTickets(client, { list, after }, tickets);
  } while (after !== null);
  return tickets;
}

/** Reads with `client` the page of the `asked` list after its cursor, adds its tickets to `tickets`, and answers the next cursor, or null after the last page.
 * @param client the Linear client
 * @param asked the list to read, and the cursor of its page
 */
async function collectTickets(client: Client, asked: PickPageRequest, tickets: Ticket[]): Promise<string | null> {
  const { list, after } = asked;
  const page = pageOf(list.page(await query<unknown>(client, list.text, { ...list.variables, after })));
  tickets.push(...page.tickets);
  return page.next;
}

/**
 * The query the Pick view's list is read with, for the host file's `tickets.pick`. PURE.
 *
 * With no `tickets.pick`, or `"assigned"`: the key's own open tickets, as the board always asked. Reading every open ticket the key can see
 * is 19 MB and 53 s on a workspace of this size, past the page's 30 s and 8 MB limits, so the Pick view showed nothing. The
 * other people's tickets are read one scope at a time instead (`people()` and `scoped()`).
 * For a team or a project: every open ticket of it, which is bounded, in one `issues` list paged a page at a time, each ticket carrying its assignee
 * so the Pick view can choose the assignee in the page. The team or the project is passed as a variable, never written into the query's text.
 * @param scope the Pick view's scope: the key's own tickets, a team or a project
 */
export function pickQuery(scope: PickScope): PickQuery {
  if (scope === "assigned") return assignedPickQuery();
  return narrowedPickQuery(scope);
}

function assignedPickQuery(): PickQuery {
  return {
    text: `query($after: String) { viewer { assignedIssues(first: ${PAGE}, after: $after, filter: { ${OPEN} }) {
            nodes { ${ISSUE_FIELDS} } pageInfo { hasNextPage endCursor } } } }`,
    variables: {},
    page: (data) => (data as AssignedIssuesData).viewer.assignedIssues,
  };
}

function narrowedPickQuery(scope: Exclude<PickScope, "assigned">): PickQuery {
  const narrowed = "team" in scope ? { name: "team", filter: "team: { key: { eq: $team } }", value: scope.team }
    : { name: "project", filter: "project: { name: { eq: $project } }", value: scope.project };
  return {
    text: `query($after: String, $${narrowed.name}: String!) { issues(first: ${PAGE}, after: $after, filter: { ${narrowed.filter}, ${OPEN} }) {
            nodes { ${ISSUE_FIELDS} } pageInfo { hasNextPage endCursor } } }`,
    variables: { [narrowed.name]: narrowed.value },
    page: (data) => (data as IssuesData).issues,
  };
}

/** The state types of a ticket that has not started: Backlog and Todo. */
const NOT_STARTED = '"backlog", "unstarted"';

/**
 * The query the open tickets that carry a label and have not started are read with: the label passed as a variable, never written into the query's text, each ticket with the time it was created. PURE.
 */
export const labelledQuery = (): string =>
  `query($after: String, $label: String!) { issues(first: ${PAGE}, after: $after, filter: { labels: { name: { eqIgnoreCase: $label } }, state: { type: { in: [${NOT_STARTED}] } } }) {
            nodes { ${ISSUE_FIELDS} createdAt } pageInfo { hasNextPage endCursor } } }`;

/**
 * Every open ticket of the workspace that carries `label` and has not started, a page at a time: the source's `labelled`.
 * @param client the Linear client
 * @param label the label's name
 * @param after the cursor of the page to read, none for the first
 */
export async function labelledOf(client: Client, label: string, after: string | null = null): Promise<Ticket[]> {
  const { issues } = await query<IssuesData>(client, labelledQuery(), { after, label });
  const tickets = issues.nodes.map(toTicket);
  return issues.pageInfo.hasNextPage ? [...tickets, ...(await labelledOf(client, label, issues.pageInfo.endCursor))] : tickets;
}

/** One page of a scope's tickets, with the cursor of the next.
 * @param client the Linear client
 * @param scope the scope the page is read for
 * @param after the cursor of the page to read, null for the first
 */
export async function scopedPage(client: Client, scope: string, after: string | null): Promise<ScopePage> {
  const list = scopedQuery(scope);
  const { issues } = await query<IssuesData>(client, list.text, { ...list.variables, after });
  return pageOf(issues);
}

/**
 * The query one scope's page is read with: a person's open tickets, the unassigned ones, or every open one. The person is passed as a variable, never
 * written into the query's text. PURE.
 * @param scope the person's id, "unassigned", or "anyone"
 */
export function scopedQuery(scope: string): ScopedQuery {
  const isPerson = scope !== "unassigned" && scope !== "anyone";
  const filter = scope === "unassigned" ? `assignee: { null: true }, ${OPEN}` : (isPerson ? `assignee: { id: { eq: $who } }, ${OPEN}` : OPEN);
  return {
    text: `query($after: String${isPerson ? ", $who: ID!" : ""}) { issues(first: ${PAGE}, after: $after, filter: { ${filter} }) {
            nodes { ${ISSUE_FIELDS} } pageInfo { hasNextPage endCursor } } }`,
    variables: isPerson ? { who: scope } : {},
  };
}

/** How many tickets a search answers: the first page of Linear's ranking, which is what a person reads. */
export const SEARCH_RESULTS = 25;

/**
 * The search of the whole workspace's open tickets by words: Linear's `searchIssues`, the words passed as a variable. With `closed` it drops the open filter and asks for
 * archived tickets too, since Linear archives a closed ticket after a while. PURE.
 * @param options the search's options, `closed` among them
 */
export const searchQuery = (options: SearchOptions = {}): string =>
  `query($term: String!) { searchIssues(term: $term, first: ${SEARCH_RESULTS}${options.closed === true ? ", includeArchived: true" : `, filter: { ${OPEN} }`}) { nodes { ${ISSUE_FIELDS} createdAt } } }`;

/** The state types of a ticket that is not open, as {@link OPEN} leaves them out. */
const NOT_OPEN = new Set(["completed", "canceled", "duplicate"]);

/**
 * The open tickets of the whole workspace that match `text`, whoever holds them and whatever their project. A key (`A11-12`) is also read by key, so the ticket it names comes first
 * even where Linear's ranking puts it lower; a closed ticket by that key is left out, as the search leaves closed ones out, unless `closed` asks for closed tickets too. Empty words find nothing.
 * @param client the Linear client
 * @param text the words to search for
 * @param options the search's options, `closed` among them
 */
export async function searchOf(client: Client, text: string, options: SearchOptions): Promise<Ticket[]> {
  const term = text.trim();
  if (term === "") return [];
  const isClosed = options.closed === true;
  const { searchIssues } = await query<SearchData>(client, searchQuery(options), { term });
  const found = searchIssues.nodes.map(toTicket);
  if (!TICKET_KEY.test(term)) return found;
  const named = await issue<IssueNode>(client, term, ISSUE_FIELDS);
  const isSkipNamed = named === null || (!isClosed && NOT_OPEN.has(named.state.type));
  if (isSkipNamed) return found;
  return [toTicket(named), ...found.filter(({ key }) => key !== named.identifier)];
}

