// @ts-check
// module: Linear's filing of a new-ticket run's tickets (tracker contract 1.15, HEY-285): every name found first, then each ticket created once under an id the board chose
//
// THE BOARD FILES WHAT THE RUN WROTE. Linear's MCP server renamed its tools and every new-ticket run failed for hours, so filing now goes through the board's GraphQL calls, which a rename of those tools cannot reach. Every
// value is a GraphQL variable. The calls are `linear.ts`'s own, passed in as `LinearCalls`.
import type { RunFiling, RunTicket } from "../../src/plugins/contracts/tracker.ts";
import type { PickScope } from "../../src/ticket-mode/settings.ts";
import { LINEAR_PRIORITIES, createIssueUnder, teamKeyed, teamOfWorkspace, type LinearCalls, type Team } from "./tracker-writes.ts";

type Filed = { identifier: string; url: string };

/** Linear's {@link RunFiling} over `calls`, with the board's `tickets.pick` scope. */
export const linearRunFiling = (calls: LinearCalls, pick: PickScope): RunFiling => ({
  async resolve(ticket) {
    const { team, parentId } = await placeOf(calls, ticket, pick);
    const projectId = ticket.project === null ? null : await projectIdOf(calls, ticket.project);
    const labelIds = await Promise.all(ticket.labels.map((name) => labelIdOf(calls, name, team)));
    const input = { title: ticket.title, description: ticket.description, priority: LINEAR_PRIORITIES[ticket.priority], teamId: team.id,
      ...(projectId === null ? {} : { projectId }), ...(labelIds.length === 0 ? {} : { labelIds }), ...(parentId === null ? {} : { parentId }) };
    return { team: team.key, input };
  },
  async create({ input }, { id, parentId }) {
    const read = () => calls.query<{ issue: Filed | null }>("query($id: String!) { issue(id: $id) { identifier url } }", { id }).then(({ issue }) => issue);
    const issue = (await filedUnder(read)) ?? await createIssueUnder<Filed>(calls, { id, fields: "identifier url", input: { ...input, ...(parentId === null ? {} : { parentId }) } });
    if (issue === null) throw new Error(`Linear did not file the ticket "${String(input.title)}"`);
    return { key: issue.identifier, url: issue.url };
  },
});

/** What `read` answers, or null when Linear says it holds nothing by that id: a read that failed for another reason is thrown, since the ticket may be there. */
async function filedUnder(read: () => Promise<Filed | null>): Promise<Filed | null> {
  try {
    return await read();
  } catch (err) {
    if (/entity not found/i.test(String((err as Error).message))) return null;
    throw err;
  }
}

/** The team `ticket` is filed in, and its existing parent's id: the ticket's own team, else the parent's, else the one the workspace gives. */
async function placeOf(calls: LinearCalls, ticket: RunTicket, pick: PickScope): Promise<Readonly<{ team: Team; parentId: string | null }>> {
  const parent = ticket.parent === null ? null : await calls.issue<{ id: string; team: Team }>(ticket.parent, "id team { id key }");
  if (ticket.parent !== null && parent === null) throw calls.noSuchTicket(ticket.parent);
  const team = ticket.team !== null ? await teamKeyed(calls, ticket.team) : parent?.team ?? await teamOfWorkspace(calls, pick);
  return { team, parentId: parent?.id ?? null };
}

/** The id of the project named `name`. THROWS when Linear has none of that name, or more than one. */
async function projectIdOf(calls: LinearCalls, name: string): Promise<string> {
  const { projects }: { projects: { nodes: { id: string }[] } } = await calls.query("query($name: String!) { projects(first: 2, filter: { name: { eq: $name } }) { nodes { id } } }", { name });
  if (projects.nodes.length !== 1) throw new Error(`Linear has ${projects.nodes.length === 0 ? "no" : "more than one"} project named ${name}`);
  return projects.nodes[0].id;
}

/** The id of the label named `name` that `team` can use: the team's own, else the workspace's. THROWS when there is none. */
async function labelIdOf(calls: LinearCalls, name: string, team: Team): Promise<string> {
  const { issueLabels }: { issueLabels: { nodes: { id: string; team: { id: string } | null }[] } } = await calls.query(
    "query($name: String!) { issueLabels(first: 50, filter: { name: { eq: $name } }) { nodes { id team { id } } } }", { name });
  const usable = issueLabels.nodes.find((label) => label.team?.id === team.id) ?? issueLabels.nodes.find((label) => label.team === null);
  if (usable === undefined) throw new Error(`team ${team.key} has no label named ${name}`);
  return usable.id;
}
