/** A team as the workspace holds it. */
export type StubTeam = { id: string; key: string; states: { name: string; type: string }[]; labels: { name: string; isGroup: boolean }[] };

/** A request the workspace was sent. */
export type StubRequest = Readonly<{ query: string; variables: StubVariables }>;

/** A workflow state a new team holds: its name and its type. */
export type StubState = Readonly<{ name: string; type: string }>;

/** The options of a workspace: its teams, and the name of a mutation it refuses. */
export type StubOptions = Readonly<{ teams?: StubTeam[]; refuse?: string }>;

/** A ticket the workspace holds: its identifier, its team's key, its title and its description. */
export type Ticket = { identifier: string; team: string; title: string; description: string };

/** Answers a request from its variables. */
export type Answerer = (variables: StubVariables) => unknown;

/** Whether a ticket is one a read finds. */
export type TicketMatch = (ticket: Ticket) => boolean;

/** The input of a mutation: the team it writes in, and what it makes there. */
export type StubInput = Readonly<{ id: string; teamId: string; name: string; type: string; title: string; description: string }>;

/** The variables of a request: what each query and mutation the workspace knows sends. */
export type StubVariables = Readonly<{ id?: string; key?: string; title?: string; team?: string; number?: number; input: StubInput }>;
