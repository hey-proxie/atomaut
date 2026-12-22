// @ts-check
/**
 * Linear's setup operations of tracker contract 1.14 (HEY-8): list a team's states and labels, find an epic, and create a state, a label or an epic in it.
 *
 * THE BOARD'S SOURCE AND DOCTOR'S ROWS SHARE THEM, so a team is read and written one way. The calls are `linear.ts`'s own, passed in, and every value is a GraphQL variable. Nothing here runs on its own: something
 * is created only when a person consented (`doctor --fix`, or onboarding).
 */
import { randomUUID } from "node:crypto";
import type { NewStateType, TrackerSetup } from "../../src/plugins/contracts/tracker.ts";
import type { PickScope } from "../../src/ticket-mode/settings.ts";
import { type LinearCalls, type Team, teamKeyed, teamOfWorkspace } from "./tracker-writes.ts";

/** Linear requires a colour of a new state: its own grey for work not started, and its yellow for work under way. */
const STATE_COLOURS: Readonly<Record<NewStateType, string>> = Object.freeze({ unstarted: "#e2e2e2", started: "#f2c94c" });

/** The contract's setup, and the key of the team a ticket with no parent is filed in: `tickets.pick`'s, else the workspace's only team. */
export type LinearSetup = TrackerSetup & Readonly<{ filingTeam: () => Promise<string> }>;

type Query = Pick<LinearCalls, "query">;
type Creating = Pick<LinearCalls, "query" | "create">;

/** {@link LinearSetup} over `calls`, filing in the team `pick` names. A team's id is read once and kept. */
export function linearSetup(calls: Creating, pick: PickScope = "assigned"): LinearSetup {
  const { idOf, remember } = teamIds(calls);
  return {
    filingTeam: async () => remember(await teamOfWorkspace(calls, pick)).key,
    states: async (team) => statesOf(calls, await idOf(team)),
    labels: async (team) => labelsOf(calls, await idOf(team)),
    findEpic: async (team, title) => findEpic(calls, { id: await idOf(team), title }),
    createState: async (team, name, type) => createState(calls, { teamId: await idOf(team), name, type, color: STATE_COLOURS[type] }),
    createLabel: async (team, name) => createLabel(calls, { teamId: await idOf(team), name }),
    createEpic: async (team, { title, description }) => createEpic(calls, { teamId: await idOf(team), title, description }),
  };
}

/** The ids of the teams read through `calls`, each kept once read: by key, and as a team already read is remembered. */
function teamIds(calls: Query) {
  const known = new Map<string, Team>();
  const remember = (team: Team): Team => {
    known.set(team.key, team);
    return team;
  };
  const idOf = async (key: string): Promise<string> => (known.get(key) ?? remember(await teamKeyed(calls, key))).id;
  return { idOf, remember };
}

async function statesOf(calls: Query, id: string): Promise<Readonly<{ name: string; type: string }>[]> {
  const { workflowStates }: { workflowStates: { nodes: { name: string; type: string }[] } } = await calls.query(
    "query($id: ID!) { workflowStates(first: 250, filter: { team: { id: { eq: $id } } }) { nodes { name type } } }", { id });
  return workflowStates.nodes;
}

/** The labels of the team `id` and of the workspace, read through `calls`: one name per label, without a group, which no ticket is given. */
async function labelsOf(calls: Query, id: string): Promise<string[]> {
  const { issueLabels }: { issueLabels: { nodes: { name: string; isGroup: boolean }[] } } = await calls.query(
    "query($id: ID!) { issueLabels(first: 250, filter: { or: [{ team: { id: { eq: $id } } }, { team: { null: true } }] }) { nodes { name isGroup } } }", { id });
  return issueLabels.nodes.filter(({ isGroup }) => !isGroup).map(({ name }) => name);
}

/** The issue filter's clause for a ticket that is still open: not completed, canceled or a duplicate. */
export const OPEN = 'state: { type: { nin: ["completed", "canceled", "duplicate"] } }';

async function findEpic(calls: Query, { id, title }: Readonly<{ id: string; title: string }>): Promise<Readonly<{ key: string }> | null> {
  const { issues }: { issues: { nodes: { identifier: string }[] } } = await calls.query(
    `query($id: ID!, $title: String!) { issues(first: 1, filter: { team: { id: { eq: $id } }, title: { eq: $title }, ${OPEN} }) { nodes { identifier } } }`, { id, title });
  return issues.nodes[0] === undefined ? null : { key: issues.nodes[0].identifier };
}

async function createState(calls: Query, input: Readonly<{ teamId: string; name: string; type: NewStateType; color: string }>): Promise<void> {
  const { workflowStateCreate }: { workflowStateCreate: { success: boolean } } = await calls.query(
    "mutation($input: WorkflowStateCreateInput!) { workflowStateCreate(input: $input) { success } }", { input });
  if (!workflowStateCreate.success) throw new Error(`Linear did not create the state ${input.name}`);
}

async function createLabel(calls: Query, input: Readonly<{ teamId: string; name: string }>): Promise<void> {
  const { issueLabelCreate }: { issueLabelCreate: { success: boolean } } = await calls.query(
    "mutation($input: IssueLabelCreateInput!) { issueLabelCreate(input: $input) { success } }", { input });
  if (!issueLabelCreate.success) throw new Error(`Linear did not create the label ${input.name}`);
}

/** Files, through `calls`, the epic `input` describes under an id of its own, so it is filed once however often the create is tried (HEY-272). */
async function createEpic(calls: Creating, input: Readonly<{ teamId: string; title: string; description: string }>): Promise<Readonly<{ key: string }>> {
  const id = randomUUID();
  const epic = await calls.create<{ identifier: string }>({
    text: "mutation($input: IssueCreateInput!) { issueCreate(input: $input) { success issue { identifier } } }",
    variables: { input: { id, ...input } },
    made: epicIn,
    find: async () => (await calls.query<{ issue: { identifier: string } | null }>("query($id: String!) { issue(id: $id) { identifier } }", { id })).issue,
  });
  if (epic === null) throw new Error(`Linear did not create the epic "${input.title}"`);
  return { key: epic.identifier };
}

/** The epic the create's answer `data` says was filed, or null when Linear did not file it. PURE. */
function epicIn(data: unknown): { identifier: string } | null {
  const { issueCreate } = data as { issueCreate: { success: boolean; issue: { identifier: string } | null } };
  return issueCreate.success ? issueCreate.issue : null;
}
