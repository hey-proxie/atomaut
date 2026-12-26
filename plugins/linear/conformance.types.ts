/** A ticket the fake Linear workspace holds, as the tests set it up and change it. */
export type HeldTicket = {
  id: string; identifier: string; title: string; description: string; state: string; blockedBy: string[]; comments: { body: string; createdAt: string }[]; relations?: { type: string; other: string }[];
  /** When the ticket was archived: Linear's `archivedAt`, absent while it is not. */
  archivedAt?: string;
};

/** What `setup` made in the fake workspace: its states and its labels. */
export type MadeSetup = { states: { name: string; type: string }[]; labels: string[] };

/** Answers a mutation of the fake workspace from its variables. */
export type MutationHandler = (variables: Record<string, unknown>) => unknown;

/** The fields of a ticket an update may set. */
export type TicketEdit = { title?: string; description?: string };

/** The input of a ticket creation: the team it is filed in, and its title and description. */
export type TicketCreation = { teamId: string; title: string; description: string };

/** The query text of a setup read, and the title it asks for. */
export type SetupQuery = Readonly<{ text: string; title: unknown }>;

/** The state or label `setup` creates: its name, and its type when it is a state. */
export type StateOrLabelInput = Readonly<{ name: string; type?: string }>;
