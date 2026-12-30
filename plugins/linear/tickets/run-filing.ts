// @ts-check
/**
 * Linear's filing of a new-ticket run's tickets (tracker contract 1.15, HEY-285): every name found first, then each ticket created once under an id the board chose.
 *
 * THE BOARD FILES WHAT THE RUN WROTE. Linear's MCP server renamed its tools and every new-ticket run failed for hours, so filing now goes through the board's GraphQL calls, which a rename of those tools cannot reach. Every
 * value is a GraphQL variable. The calls are `linear.ts`'s own, passed in as `LinearCalls`.
 */
import type { ResolvedRunTicket, RunFiling, RunTicket } from "../../../src/plugins/contracts/tracker-records.types.ts";
import type { PickScope } from "../../../src/ticket-mode/settings/index.types.ts";
import type { FiledReader, FoundLabels, LabelsSearch, ProjectsLookup } from "./run-filing.types.ts";
import { groupedName, teamLabelId } from "./team-label.ts";
import { createIssueUnder, LINEAR_PRIORITIES, missingTicketLabel, teamKeyed, teamOfWorkspace } from "./tracker-writes.ts";
import type { Filed, Filing, IssueRead, LinearCalls, ParentIssue, Placement, Team } from "./tracker-writes.types.ts";

/**
 * Linear's {@link RunFiling}.
 * @param calls the calls to Linear
 * @param filing the instance's ticket label and the board's `tickets.pick` scope
 */
export const linearRunFiling = (calls: LinearCalls, filing: Filing): RunFiling => ({
  resolve: (ticket) => resolveIn(calls, ticket, filing),
  create: (resolved, at) => createIn(calls, resolved, at),
});

/**
 * Every name `ticket` uses, found, as the input that creates it.
 * @param calls the calls to Linear
 * @param ticket the ticket as the run wrote it
 * @param filing the instance's ticket label and the board's team scope
 */
async function resolveIn(calls: LinearCalls, ticket: RunTicket, filing: Filing): Promise<ResolvedRunTicket> {
  const { team, parentId } = await placeOf(calls, ticket, filing.pick);
  const projectId = ticket.project === null ? null : await projectIdOf(calls, ticket.project);
  const { ids: labelIds, leftOut } = await labelsFor(calls, filing, { names: ticket.labels, team });
  const placed = { ...(projectId !== null && { projectId }), ...(labelIds.length > 0 && { labelIds }), ...(parentId !== null && { parentId }) };
  return { team: team.key, input: { title: ticket.title, description: describedWithout(ticket.description, leftOut, team), priority: LINEAR_PRIORITIES[ticket.priority], teamId: team.id, ...placed } };
}

/**
 * The ticket under `id`, created unless it is there already.
 * @param calls the calls to Linear
 * @param resolved the ticket with its names found
 * @param resolved.input the create's input
 * @param at the id to file it under, and the id of a parent the run filed
 * @param at.id the UUID it is filed under
 * @param at.parentId the UUID of a parent the run filed, or null
 */
async function createIn(calls: LinearCalls, { input }: ResolvedRunTicket, { id, parentId }: Parameters<RunFiling["create"]>[1]): ReturnType<RunFiling["create"]> {
  const read: FiledReader = async () => {
    const { issue } = await calls.query<IssueRead<Filed>>("query($id: String!) { issue(id: $id) { identifier url } }", { id });
    return issue;
  };
  const issue = (await filedUnder(read)) ?? await createIssueUnder<Filed>(calls, { id, fields: "identifier url", input: { ...input, ...(parentId !== null && { parentId }) } });
  if (issue === null) throw new Error(`Linear did not file the ticket "${String(input.title)}"`);
  return { key: issue.identifier, url: issue.url };
}

/**
 * What `read` answers, or null when Linear says it holds nothing by that id: a read that failed for another reason is thrown, since the ticket may be there.
 * @param read the read of the ticket by its id
 */
async function filedUnder(read: FiledReader): Promise<Filed | null> {
  try {
    return await read();
  } catch (error) {
    if (/entity not found/i.test(String((error as Error).message))) return null;
    throw error;
  }
}

/**
 * The team `ticket` is filed in, and its existing parent's id: the ticket's own team, else the parent's, else the one the workspace gives.
 * @param calls the calls to Linear
 * @param ticket the ticket as the run wrote it
 * @param pick the board's `tickets.pick` scope
 */
async function placeOf(calls: LinearCalls, ticket: RunTicket, pick: PickScope): Promise<Placement> {
  const parent = ticket.parent === null ? null : await calls.issue<ParentIssue>(ticket.parent, "id team { id key }");
  if (parent === null && ticket.parent !== null) throw calls.noSuchTicket(ticket.parent);
  const team = ticket.team === null ? parent?.team ?? await teamOfWorkspace(calls, pick) : await teamKeyed(calls, ticket.team);
  return { team, parentId: parent?.id ?? null };
}

/**
 * The id of the project named `name`. THROWS when Linear has none of that name, or more than one.
 * @param calls the calls to Linear
 * @param name the project's name
 */
async function projectIdOf(calls: LinearCalls, name: string): Promise<string> {
  const { projects }: ProjectsLookup = await calls.query("query($name: String!) { projects(first: 2, filter: { name: { eq: $name } }) { nodes { id } } }", { name });
  if (projects.nodes.length !== 1) throw new Error(`Linear has ${projects.nodes.length === 0 ? "no" : "more than one"} project named ${name}`);
  return projects.nodes[0].id;
}

/**
 * The labels of `names` that `team` can use, and those it cannot, each as written. THROWS when the one it cannot use is the instance's ticket label, plainly or by its group.
 * @param calls the calls to Linear
 * @param filing the board's filing settings
 * @param filing.ticketLabel the instance's ticket label
 * @param search what the ticket asks
 * @param search.names the labels it names
 * @param search.team the team it is filed in
 */
async function labelsFor(calls: LinearCalls, { ticketLabel }: Filing, { names, team }: LabelsSearch): Promise<FoundLabels> {
  const found = await Promise.all(names.map(async (text) => ({ text, id: await teamLabelId(calls, { text, team }) })));
  const leftOut = [...new Set(found.filter(({ id }) => id === null).map(({ text }) => text))];
  if (ticketLabel !== null && leftOut.some((text) => isSameLabel(text, ticketLabel))) throw missingTicketLabel(team, ticketLabel);
  return { ids: [...new Set(found.flatMap(({ id }) => id ?? []))], leftOut };
}

/** Whether `written` names the label the setting `set` names: the same text, or either is the other's name without its group. PURE. */
const isSameLabel = (written: string, set: string): boolean => written === set || groupedName(written)?.name === set || groupedName(set)?.name === written;

/**
 * `description`, ending with the section that names the labels left out, or as it is when none was. A section of its own, so that nothing reads it as part of the Done-when or an After-merge list. PURE.
 * @param description the ticket's description
 * @param leftOut the labels the team lacks
 * @param team the team the ticket is filed in
 */
function describedWithout(description: string, leftOut: readonly string[], team: Team): string {
  if (leftOut.length === 0) return description;
  const names = leftOut.map((name) => `\`${name}\``).join(", ");
  return `${description.trimEnd()}\n\n## Labels left out\n\nThe board filed this ticket without these labels, which team ${team.key} does not have: ${names}.`;
}
