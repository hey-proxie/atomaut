import type { Entry } from "../queue/queue-entries-and-outcomes.ts";

/** An agent that holds a run's session: its workspace, label, name, session id and status as herdr lists it. */
export type Occupant = Readonly<{ workspace: string; label: string; name: string | null; session: string | null; status: string }>;

/** A session close herdr refused: the workspace and the reason it gave. */
export type Refusal = Readonly<{ workspace: string; why: string }>;

/** The runs of one session being settled: their members, the agents holding the session, and the parked runs. */
export type SessionRun = Readonly<{ members: readonly Entry[]; holders: readonly Occupant[]; parked: ReadonlySet<string> }>;

/** The outcome of closing a run's leftover agents: the workspaces closed, and the refusal if one would not close. */
export type LeftoverClosing = Readonly<{ closed: string[]; refused: Refusal | null }>;

/** What holds a session at a pass: the working agent, the agent waiting on a person, and a refused close. */
export type SessionHolding = Readonly<{ working: Occupant | undefined; waitingForPerson: Occupant | undefined; refused: Refusal | null }>;

/** The wait and note a session hold records for the members of a run. */
export type SessionHold = Readonly<{ members: readonly Entry[]; wait: string | undefined; note: string | undefined }>;

