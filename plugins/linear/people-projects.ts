/**
 * Who holds the open tickets, the projects a workspace has, and the key's own person.
 */
import type { Assignee, People, ScopePage, TrackerProject } from "../../src/plugins/contracts/tracker.ts";
import type { Client } from "./call-send.ts";
import { query } from "./graphql-requests.ts";
import { OPEN } from "./setup.ts";
import { pageOf } from "./ticket-fields.ts";
import { pickQuery } from "./ticket-lists.ts";

/** Pages of the people read, which carry only the assignee, so a page can be large. */
const PEOPLE_PAGE = 250;

/**
 * Who holds the open tickets: each assignee with the count of their open tickets, and how many have none. Read a page at a time.
 * @param client the Linear client
 */
export async function peopleOf(client: Client): Promise<People> {
  const held: HeldTickets = new Map();
  let after: string | null = null;
  do {
    after = await countPage(client, after, held);
  } while (after !== null);
  return peopleIn(held);
}

/** How many tickets each assignee holds, by their id; the tickets nobody holds are under null. */
type HeldTickets = Map<string | null, { assignee: Assignee | null; count: number }>;

/** Reads with `client` the page of open tickets `after` the cursor, counts each into `held`, and answers the next cursor, or null after the last page.
 * @param client the Linear client
 * @param after the cursor of the page to read, null for the first
 * @param held the count of tickets per assignee, which this page adds to
 */
async function countPage(client: Client, after: string | null, held: HeldTickets): Promise<string | null> {
  const text = `query($after: String) { issues(first: ${PEOPLE_PAGE}, after: $after, filter: { ${OPEN} }) { nodes { assignee { id name } } pageInfo { hasNextPage endCursor } } }`;
  const { issues }: { issues: { nodes: { assignee: Assignee | null }[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } } } = await query(client, text, { after });
  for (const { assignee } of issues.nodes) countTicket(held, assignee);
  return issues.pageInfo.hasNextPage ? issues.pageInfo.endCursor : null;
}

/** Counts into `held` one ticket of `assignee`, or of nobody when it is null.
 * @param held the count of tickets per assignee
 * @param assignee the ticket's assignee, or null
 */
function countTicket(held: HeldTickets, assignee: Assignee | null): void {
  const id = assignee === null ? null : assignee.id;
  held.set(id, { assignee, count: (held.get(id)?.count ?? 0) + 1 });
}

/** Each person of `held` with how many of the tickets are theirs, how many tickets have none, and how many there are. PURE.
 * @param held the count of tickets per assignee
 */
function peopleIn(held: HeldTickets): People {
  const people = [...held.values()].flatMap(({ assignee, count }) => (assignee === null ? [] : [{ id: assignee.id, name: assignee.name, count }]));
  const unassigned = held.get(null)?.count ?? 0;
  return { people, unassigned, total: people.reduce((sum, { count }) => sum + count, unassigned) };
}

export async function viewerName(client: Client): Promise<string> {
  return (await me(client)).name;
}

/** The key's person: their id, and the name Linear has for them, or their email when it has none.
 * @param client the Linear client
 */
export async function me(client: Client): Promise<Assignee> {
  const { viewer }: { viewer: { id: string; name: string | null; email: string | null } } = await query(client, "query { viewer { id name email } }", {});
  return { id: viewer.id, name: viewer.name || viewer.email || "the key's user" };
}

/** Pages of the projects read, which carry only the id and the name, so a page can be large. */
const PROJECT_PAGE = 100;

/** A project as Linear answers it: a completed or canceled one has the time it ended. */
type ProjectNode = { id: string; name: string; completedAt: string | null; canceledAt: string | null };

/** The open projects, by name: Linear leaves archived ones out of `projects`, and a completed or canceled one is left out here. Read a page at a time.
 * @param client the Linear client
 */
export async function projectsOf(client: Client): Promise<TrackerProject[]> {
  const projects: TrackerProject[] = [];
  let after: string | null = null;
  do {
    after = await collectProjects(client, after, projects);
  } while (after !== null);
  return projects.sort((a, b) => a.name.localeCompare(b.name));
}

/** Reads with `client` the page of projects `after` the cursor, adds the open ones to `projects`, and answers the next cursor, or null after the last page.
 * @param client the Linear client
 * @param after the cursor of the page to read, null for the first
 * @param projects the list the open projects are added to
 */
async function collectProjects(client: Client, after: string | null, projects: TrackerProject[]): Promise<string | null> {
  const text = `query($after: String) { projects(first: ${PROJECT_PAGE}, after: $after) { nodes { id name completedAt canceledAt } pageInfo { hasNextPage endCursor } } }`;
  const answer: { projects: { nodes: ProjectNode[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } } } = await query(client, text, { after });
  for (const { id, name, completedAt, canceledAt } of answer.projects.nodes) if (completedAt === null && canceledAt === null) projects.push({ id, name });
  return answer.projects.pageInfo.hasNextPage ? answer.projects.pageInfo.endCursor : null;
}

/** One page of the open tickets of the project named `project`: the query `tickets.pick` reads a project with, the name passed as a variable.
 * @param client the Linear client
 * @param project the project's name
 * @param after the cursor of the page to read, null for the first
 */
export async function projectPageOf(client: Client, project: string, after: string | null): Promise<ScopePage> {
  const list = pickQuery({ project });
  return pageOf(list.page(await query<unknown>(client, list.text, { ...list.variables, after })));
}
