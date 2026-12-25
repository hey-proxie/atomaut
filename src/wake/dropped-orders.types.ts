import type { writeFileSync } from "node:fs";

/** A queued order as the unknown-session sweep reads it: its id, its session, its prompt and when it was queued. */
export type UnknownOrder = { id: string; session: string; prompt: string; queuedAt?: number };

/** An order's text: its id, session and prompt. */
export type OrderText = { id: string; session: string; prompt: string };

/** Runs a comment command and returns its output. */
export type PostCommand = (arguments_: string[]) => string;

/** The seats, the reads and the writes one sweep over the queue for unknown sessions makes. */
export type UnknownDropDependencies = {
  agents: readonly { label: string; status: string; paneless?: boolean }[]; roster: readonly string[]; isLead: (label: string) => boolean;
  holder: (ref: number) => { open: boolean; sessions: string[] } | null; post: PostCommand; queuePath: string; paused: boolean; now?: number;
};

/** One sweep's state: the orders still waiting with their first unknown tick, the ids dropped, and the lines to say. */
export type UnknownSweep = { next: Map<string, number>; dropped: Set<string>; lines: string[] };

/** What sweeping one order is given. */
export type SweepUnknownArguments = { order: UnknownOrder; since: Record<string, number>; now: number; dependencies: UnknownDropDependencies; sweep: UnknownSweep };

/** An order's reference: its id and session. */
export type OrderRef = { id: string; session: string };

/** What dropping one order is given. */
export type DropUnknownArguments = { order: UnknownOrder; ageMs: number; now: number; queuePath: string; post: PostCommand };

/** What telling an order's row of its drop is given. */
export type TellRowArguments = { order: OrderRef; waited: string; row: number; post: PostCommand };

/** The seats a session is looked up in: the agents, the roster, the lead check and the holder lookup. */
export type UnknownSession = {
  agents: readonly { label: string; status: string; paneless?: boolean }[]; roster: readonly string[]; isLead: (label: string) => boolean;
  holder: (ref: number) => { open: boolean; sessions: string[] } | null;
};

/** What recording a drop is given beside its order: the reason, the row it was rerouted to, the writer and the clock. */
export type RecordDropOptions = { reason: string; reroutedTo?: string; write?: typeof writeFileSync; now?: number };
