/**
 * How a ticket's state moves: the completion the board makes and its undo when a person did not move the ticket, a restore, and the move to a working or planned state.
 */
import type { AutomaticCompletionUndo, StateMove } from "../../src/plugins/contracts/tracker.ts";
import type { Client } from "./index.types.ts";
import { postComment } from "./comments.ts";
import { issue, noMatchFor, noSuchTicket, setState } from "./graphql-requests.ts";

/** What moving a ticket's state reads of it: its id, its state's type and name, and the states its team has, with each one's type and position. */
export type Stateful = { id: string; state: { type: string; name: string }; team: { states: { nodes: { id: string; name: string; type: string; position: number }[] } } };
export const STATEFUL = "id state { type name } team { states { nodes { id name type position } } }";

/** The state types a ticket is finished in: a ticket of one is left alone when a run's pull request merges. */
const FINISHED_TYPES = new Set(["completed", "canceled", "duplicate"]);

/** The state types a plan moves a ticket on from: new work only, never work already planned or started back. */
export const BEFORE_PLANNING = new Set(["backlog", "triage"]);
/** The state types a worker starting moves a ticket on from: any work not yet started, a planned ticket included. */
const BEFORE_WORK = new Set([...BEFORE_PLANNING, "unstarted"]);

/** A move Linear's history records: when, the states it left and entered, and who made it. A person is its `actor`; an integration is its `botActor`, with no person. */
export type HistoryMove = {
  createdAt: string; toState: { id: string } | null; fromState: { id: string; name: string } | null; actor: { id: string } | null; botActor: { name: string | null } | null;
};

/** What undoing a completion reads of its ticket: its id, the state it is in, its team's states, and the newest of its history. */
type Completed = { id: string; state: { id: string; type: string; name: string }; team: { states: { nodes: { id: string; name: string; type: string }[] } }; history: { nodes: HistoryMove[] } };
const COMPLETED = "id state { id type name } team { states { nodes { id name type } } } history(first: 100) { nodes { createdAt toState { id } fromState { id name } actor { id } botActor { name } } }";

/**
 * A ticket already finished is left as it is, with no comment, since whoever finished it has said what they meant.
 * The move comes first: if the comment then fails, the next refresh finds the ticket completed and does nothing, rather than posting the comment twice.
 * @param client the Linear client
 * @param identifier the ticket's key
 * @param comment the comment to post once the ticket is completed
 */
export async function completeTicket(client: Client, identifier: string, comment: string): Promise<string | null> {
  const found = await issue<Stateful>(client, identifier, STATEFUL);
  if (found === null) throw noSuchTicket(identifier);
  if (FINISHED_TYPES.has(found.state.type)) return null;
  const [target] = found.team.states.nodes.filter(({ type }) => type === "completed").sort((a, b) => a.position - b.position);
  if (target === undefined) return `${identifier}'s team has no completed state, so it stays in ${found.state.name}`;
  await setState(client, { identifier, id: found.id, stateId: target.id, state: target.name });
  await postComment(client, { identifier, id: found.id }, comment);
  return null;
}

/**
 * The move comes first, as `completeTicket`'s does: a comment that then fails leaves the ticket put back, and the next refresh finds nothing completed to undo.
 * @param client the Linear client
 * @param identifier the ticket's key
 * @param comment the comment to post once the ticket is put back
 */
export async function undoAutomaticCompletionOf(client: Client, identifier: string, comment: string): Promise<AutomaticCompletionUndo> {
  const found = await issue<Completed>(client, identifier, COMPLETED);
  if (found === null) throw noSuchTicket(identifier);
  if (found.state.type !== "completed") return { reopened: null, by: "none", note: null };
  const { by, from } = completionOf(found.history.nodes, found.state.id);
  if (by === "person") return { reopened: null, by, note: null };
  if (by === "unknown") return { reopened: null, by, note: `Linear's history does not say who moved ${identifier} to ${found.state.name}` };
  if (from === null) return { reopened: null, by, note: `Linear's history does not say which state ${identifier} was in before ${found.state.name}` };
  return reopenTo(client, { identifier, comment, found, by, from });
}

async function reopenTo(client: Client, { identifier, comment, found, by, from }: Readonly<{ identifier: string; comment: string; found: Completed; by: "integration"; from: { id: string; name: string } }>): Promise<AutomaticCompletionUndo> {
  const target = found.team.states.nodes.find(({ id }) => id === from.id);
  if (target === undefined) return { reopened: null, by, note: `${identifier}'s team has no state ${from.name} any more, so it stays in ${found.state.name}` };
  await setState(client, { identifier, id: found.id, stateId: target.id, state: target.name });
  await postComment(client, { identifier, id: found.id }, comment);
  return { reopened: { from: target.name, to: found.state.name }, by, note: null };
}

/**
 * Who moved a ticket into the state `stateId` it is in now, and the state it left: the newest history entry that entered `stateId`. A person's move has an `actor`; the integration's has a
 * `botActor` and no person, which is how Linear records the GitHub integration completing a ticket on merge. A person's move wins even where a bot is named beside it. An entry with neither, or no
 * entry at all, is `unknown`. PURE.
 * @param history the ticket's move history, as Linear answers it
 * @param stateId the id of the state the ticket is in now
 */
export function completionOf(history: readonly HistoryMove[], stateId: string): Readonly<{ by: "integration" | "person" | "unknown"; from: { id: string; name: string } | null }> {
  const [newest] = history.filter(({ toState }) => toState?.id === stateId).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  if (newest === undefined) return { by: "unknown", from: null };
  const by = newest.actor !== null ? "person" : newest.botActor !== null ? "integration" : "unknown";
  return { by, from: newest.fromState };
}

/**
 * A ticket Linear no longer has has nothing to put back, and must not hold its run on the board for ever.
 * It is put back only while the ticket is still where the board put it: a person who has moved it since has moved it on, and that is theirs to keep.
 * @param client the Linear client
 * @param identifier the ticket's key
 * @param move the move to put back: the state it left and the state it entered
 */
export async function restoreStateOf(client: Client, identifier: string, move: StateMove): Promise<string | null> {
  const found = await issue<Stateful>(client, identifier, STATEFUL);
  if (found === null) return `${noMatchFor(identifier)}, so nothing was put back to ${move.from}`;
  if (found.state.name !== move.to) return null;
  const target = found.team.states.nodes.find(({ name }) => name === move.from);
  if (target === undefined) return `${identifier}'s team has no state named ${move.from}, so it stays in ${found.state.name}`;
  await setState(client, { identifier, id: found.id, stateId: target.id, state: move.from });
  return null;
}

export async function moveWorking(client: Client, identifier: string, state: string): Promise<Readonly<{ moved: StateMove | null; note: string | null }>> {
  const found = await issue<Stateful>(client, identifier, STATEFUL);
  if (found === null) throw noSuchTicket(identifier);
  return moveTo(client, { identifier, found, state, from: BEFORE_WORK });
}

/**
 * Move the ticket to its team's state named `state`, when its state's type is one of `from`. Teams name their states differently, so a team
 * without one of that name keeps the ticket's current state, and the returned note says so. `moved` is the state it moved from, and null when
 * it did not move.
 * @param client the Linear client
 * @param move the ticket's key, the ticket as read, the state to move to and the state types it may be moved from
 * @param move.identifier the ticket's key
 * @param move.found the ticket as read, with its state and its team's states
 * @param move.state the name of the state to move to
 * @param move.from the state types the ticket may be moved from
 */
export async function moveTo(client: Client, { identifier, found, state, from }: Readonly<{ identifier: string; found: Stateful; state: string; from: ReadonlySet<string> }>): Promise<Readonly<{ moved: StateMove | null; note: string | null }>> {
  if (!from.has(found.state.type)) return { moved: null, note: null };
  const target = found.team.states.nodes.find(({ name }) => name === state);
  if (target === undefined) return { moved: null, note: `${identifier}'s team has no state named ${state}, so it stays in ${found.state.name}` };
  await setState(client, { identifier, id: found.id, stateId: target.id, state });
  return { moved: { from: found.state.name, to: state }, note: null };
}
