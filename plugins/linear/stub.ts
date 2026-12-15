// @ts-check
/**
 * A Linear workspace for a test (HEY-8): the `fetch` the plugin's setup and doctor rows are answered by, holding teams with their states, labels and tickets; nothing reaches Linear.
 *
 * IT ANSWERS THE QUERIES THE SETUP AND THE ROWS SEND, AND APPLIES THEIR MUTATIONS, so a test reads what was made from the workspace rather than from what the code believes it made. A query it does not know is
 * an error answer, so a test cannot pass on a call that went unanswered. A new team holds the states a new Linear team does and no label, which is what onboarding meets.
 */

/** A team as the workspace holds it. */
export type StubTeam = { id: string; key: string; states: { name: string; type: string }[]; labels: { name: string; isGroup: boolean }[] };

/** A request the workspace was sent. */
export type StubRequest = Readonly<{ query: string; variables: Readonly<Record<string, any>> }>;

const NEW_TEAM_STATES: readonly Readonly<{ name: string; type: string }>[] = [
  { name: "Backlog", type: "backlog" }, { name: "Todo", type: "unstarted" }, { name: "In Progress", type: "started" },
  { name: "Done", type: "completed" }, { name: "Canceled", type: "canceled" }, { name: "Duplicate", type: "duplicate" },
];

/** A team with `key` as Linear makes one. */
export const newTeam = (key: string): StubTeam => ({ id: `team-${key}`, key, states: NEW_TEAM_STATES.map((state) => ({ ...state })), labels: [] });

type Ticket = { identifier: string; team: string; title: string; description: string };
type Answerer = (variables: Readonly<Record<string, any>>) => unknown;

/** A workspace of `teams`, its `fetch`, and what it was sent. `refuse` is a mutation's name the workspace answers an error for. */
export function stubLinear({ teams = [newTeam("NEW")], refuse }: Readonly<{ teams?: StubTeam[]; refuse?: string }> = {}) {
  const tickets: Ticket[] = [];
  const requests: StubRequest[] = [];
  const answers = { ...teamReadsOf(teams), ...ticketReadsOf(teams, tickets), ...writesOf(teams, tickets) };
  const fetch = (async (_url: string, init: RequestInit = {}) => {
    const request = JSON.parse(String(init.body)) as StubRequest;
    requests.push(request);
    return answered(request, answers, refuse);
  }) as typeof globalThis.fetch;
  return { fetch, teams, tickets, requests, mutations: () => requests.filter(({ query }) => query.startsWith("mutation")) };
}

/** The response to a request's `query` and `variables` from `answers`: an error for a query none of them knows, and for the one `refuse` names. */
function answered({ query, variables }: StubRequest, answers: Readonly<Record<string, Answerer>>, refuse: string | undefined): Response {
  const refused = refuse !== undefined && query.includes(refuse);
  const known = Object.keys(answers).find((part) => query.includes(part));
  if (known === undefined || refused) return Response.json({ errors: [{ message: refused ? `not allowed: ${refuse}` : `the workspace does not answer: ${query}` }] });
  return Response.json({ data: answers[known](variables) });
}

const teamById = (teams: readonly StubTeam[], id: unknown): StubTeam => teams.find((team) => team.id === id)!;

/** What the workspace of `teams` answers each read of a team with, by a part of the query only that query has. */
function teamReadsOf(teams: readonly StubTeam[]): Readonly<Record<string, Answerer>> {
  const named = ({ id, key }: StubTeam) => ({ id, key });
  return {
    "viewer { id name email }": () => ({ viewer: { id: "u-1", name: "Casey Chairman", email: "casey@example.invalid" } }),
    "teams(first: 2)": () => ({ teams: { nodes: teams.map(named) } }),
    "teams(first: 1": ({ key }) => ({ teams: { nodes: teams.filter((team) => team.key === key).map(named) } }),
    "workflowStates(": ({ id }) => ({ workflowStates: { nodes: teamById(teams, id).states } }),
    "issueLabels(first: 250": ({ id }) => ({ issueLabels: { nodes: teamById(teams, id).labels } }),
  };
}

/** What the workspace answers each read of a ticket in `tickets` with: by its title in one of `teams`, and by its key. The title's query is matched first, since it holds the other's part. */
function ticketReadsOf(teams: readonly StubTeam[], tickets: readonly Ticket[]): Readonly<Record<string, Answerer>> {
  const found = (match: (ticket: Ticket) => boolean) => tickets.filter(match);
  return {
    "title: { eq: $title }": ({ id, title }) => ({ issues: { nodes: found((ticket) => ticket.team === teamById(teams, id).key && ticket.title === title).map(({ identifier }) => ({ identifier })) } }),
    "issues(first: 1": ({ team, number }) => ({ issues: { nodes: found((ticket) => ticket.identifier === `${team}-${number}`).map(({ identifier }) => ({ id: `uuid-${identifier}` })) } }),
  };
}

/** What the workspace does for each mutation of `teams` and `tickets`, by its name. */
function writesOf(teams: readonly StubTeam[], tickets: Ticket[]): Readonly<Record<string, Answerer>> {
  return {
    workflowStateCreate: ({ input }) => addState(teamById(teams, input.teamId), input),
    issueLabelCreate: ({ input }) => addLabel(teamById(teams, input.teamId), input),
    issueCreate: ({ input }) => fileTicket(teamById(teams, input.teamId), tickets, input),
  };
}

/** Holds the state `input` names in `team`, and answers as Linear does. */
function addState(team: StubTeam, input: Readonly<Record<string, any>>) {
  team.states.push({ name: input.name, type: input.type });
  return { workflowStateCreate: { success: true } };
}

/** Holds the label `input` names in `team`, and answers as Linear does. */
function addLabel(team: StubTeam, input: Readonly<Record<string, any>>) {
  team.labels.push({ name: input.name, isGroup: false });
  return { issueLabelCreate: { success: true } };
}

/** Files the ticket `input` describes in `team`, among `tickets`, and answers with its key. */
function fileTicket(team: StubTeam, tickets: Ticket[], input: Readonly<Record<string, any>>) {
  const identifier = `${team.key}-${tickets.length + 1}`;
  tickets.push({ identifier, team: team.key, title: input.title, description: input.description });
  return { issueCreate: { success: true, issue: { identifier } } };
}
