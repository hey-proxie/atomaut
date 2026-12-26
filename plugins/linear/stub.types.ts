/** A team as the workspace holds it. */
export type StubTeam = { id: string; key: string; states: { name: string; type: string }[]; labels: { name: string; isGroup: boolean }[] };

/** A request the workspace was sent. */
export type StubRequest = Readonly<{ query: string; variables: Readonly<Record<string, any>> }>;

/** A workflow state a new team holds: its name and its type. */
export type StubState = Readonly<{ name: string; type: string }>;

/** The options of a workspace: its teams, and the name of a mutation it refuses. */
export type StubOptions = Readonly<{ teams?: StubTeam[]; refuse?: string }>;

/** A ticket the workspace holds: its identifier, its team's key, its title and its description. */
export type Ticket = { identifier: string; team: string; title: string; description: string };

/** Answers a request from its variables. */
export type Answerer = (variables: Readonly<Record<string, any>>) => unknown;

/** Whether a ticket is one a read finds. */
export type TicketMatch = (ticket: Ticket) => boolean;
