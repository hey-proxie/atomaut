import type { StateMove } from "../../../src/plugins/contracts/tracker-records.types.ts";

/** What moving a ticket's state reads of it: its id, its state's type and name, and the states its team has, with each one's type and position. */
export type Stateful = { id: string; state: { type: string; name: string }; team: { states: { nodes: { id: string; name: string; type: string; position: number }[] } } };

/** A move Linear's history records: when, the states it left and entered, and who made it. A person is its `actor`; an integration is its `botActor`, with no person. */
export type HistoryMove = {
  createdAt: string; toState: { id: string } | null; fromState: { id: string; name: string } | null; actor: { id: string } | null; botActor: { name: string | null } | null;
};

/** What undoing a completion reads of its ticket: its id, the state it is in, its team's states, and the newest of its history. */
export type Completed = { id: string; state: { id: string; type: string; name: string }; team: { states: { nodes: { id: string; name: string; type: string }[] } }; history: { nodes: HistoryMove[] } };

/** Who moved a ticket into its state, and the state it left: the integration, a person, or no one Linear names. */
export type Completion = Readonly<{ by: "integration" | "person" | "unknown"; from: { id: string; name: string } | null }>;

/** What reopening a ticket a completion moved is given: the ticket, the comment to post, who moved it, and the state it left. */
export type ReopenRequest = Readonly<{ identifier: string; comment: string; found: Completed; by: "integration"; from: { id: string; name: string } }>;

/** The outcome of a move: the state the ticket moved from, or null when it did not move, and the note saying why not. */
export type MoveOutcome = Readonly<{ moved: StateMove | null; note: string | null }>;

/** What a move to a team's state is asked with: the ticket, the ticket as read, the state's name, and the state types it may be moved from. */
export type MoveToRequest = Readonly<{ identifier: string; found: Stateful; state: string; from: ReadonlySet<string> }>;
