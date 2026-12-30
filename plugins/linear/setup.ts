// @ts-check
/**
 * Linear's setup operations of tracker contract 1.14 (HEY-8): list a team's states and labels, find an epic, and create a state, a label or an epic in it.
 *
 * THE BOARD'S SOURCE AND DOCTOR'S ROWS SHARE THEM, so a team is read and written one way. The calls are `linear.ts`'s own, passed in, and every value is a GraphQL variable. Nothing here runs on its own: something
 * is created only when a person consented (`doctor --fix`, or onboarding).
 */
import type { NewStateType } from "../../src/plugins/contracts/tracker/setup.types.ts";
import type { PickScope } from "../../src/ticket-mode/settings/index.types.ts";
import type { Creating, EpicInput, EpicKey, EpicSearch, EpicsLookup, IssueIdentifier, LabelCreated, LabelInput, LabelsLookup, LinearSetup, Query, StateCreated, StateInput, StateSummary, WorkflowStatesLookup } from "./setup.types.ts";
import { createIssueOnce, teamKeyed, teamOfWorkspace } from "./tickets/tracker-writes.ts";
import type { Team } from "./tickets/tracker-writes.types.ts";

/** Linear requires a colour of a new state: its own grey for work not started, and its yellow for work under way. */
const STATE_COLOURS: Readonly<Record<NewStateType, string>> = Object.freeze({ unstarted: "#e2e2e2", started: "#f2c94c" });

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

async function statesOf(calls: Query, id: string): Promise<StateSummary[]> {
  const { workflowStates }: WorkflowStatesLookup = await calls.query(
    "query($id: ID!) { workflowStates(first: 250, filter: { team: { id: { eq: $id } } }) { nodes { name type } } }", { id });
  return workflowStates.nodes;
}

/** The labels of the team `id` and of the workspace, read through `calls` from the page `after` to the last: one name per label, without a group, which no ticket is given. */
async function labelsOf(calls: Query, id: string, after: string | null = null): Promise<string[]> {
  const { issueLabels }: LabelsLookup = await calls.query(
    "query($id: ID!, $after: String) { issueLabels(first: 250, after: $after, filter: { or: [{ team: { id: { eq: $id } } }, { team: { null: true } }] }) { nodes { name isGroup } pageInfo { hasNextPage endCursor } } }",
    { id, after });
  const names = issueLabels.nodes.filter(({ isGroup }) => !isGroup).map(({ name }) => name);
  const { hasNextPage, endCursor } = issueLabels.pageInfo;
  return hasNextPage ? [...names, ...(await labelsOf(calls, id, endCursor))] : names;
}

/** The issue filter's clause for a ticket that is still open: not completed, canceled or a duplicate. */
export const OPEN = 'state: { type: { nin: ["completed", "canceled", "duplicate"] } }';

async function findEpic(calls: Query, { id, title }: EpicSearch): Promise<EpicKey | null> {
  const { issues }: EpicsLookup = await calls.query(
    `query($id: ID!, $title: String!) { issues(first: 1, filter: { team: { id: { eq: $id } }, title: { eq: $title }, ${OPEN} }) { nodes { identifier } } }`, { id, title });
  return issues.nodes[0] === undefined ? null : { key: issues.nodes[0].identifier };
}

async function createState(calls: Query, input: StateInput): Promise<void> {
  const { workflowStateCreate }: StateCreated = await calls.query(
    "mutation($input: WorkflowStateCreateInput!) { workflowStateCreate(input: $input) { success } }", { input });
  if (!workflowStateCreate.success) throw new Error(`Linear did not create the state ${input.name}`);
}

async function createLabel(calls: Query, input: LabelInput): Promise<void> {
  const { issueLabelCreate }: LabelCreated = await calls.query(
    "mutation($input: IssueLabelCreateInput!) { issueLabelCreate(input: $input) { success } }", { input });
  if (!issueLabelCreate.success) throw new Error(`Linear did not create the label ${input.name}`);
}

/** Files the epic `input` describes through `calls`, once (HEY-272). */
async function createEpic(calls: Creating, input: EpicInput): Promise<EpicKey> {
  const epic = await createIssueOnce<IssueIdentifier>(calls, input, "identifier");
  if (epic === null) throw new Error(`Linear did not create the epic "${input.title}"`);
  return { key: epic.identifier };
}
