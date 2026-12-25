/** The session or other field an item is judged by, when it names one. */
export type SessionItem = { session?: string };

/** The closes list of a pull request, when it has one. */
export type ClosesItem = { closes?: number[] };

/** A board the keyed resolver reads: its claimed rows, its open pull requests, and the trackers that keep them. */
export type KeyedBoard = { rows?: object[]; prs?: object[]; trackers?: Record<string, object[]> };

/** A board an escalation is read from: its claimed rows and its open pull requests. */
export type EscalationBoard = { rows?: object[]; prs?: object[] };

/** A test body that runs in a scratch directory. */
export type ScratchBody = (directory: string) => void;

/** The minutes a tick run covers, and how many rows are shelved at each tick. */
export type TickRange = { from: number; to: number; count: number };

/** The comments and log lines a tick run has written so far, collected in place. */
export type SeenEffects = { comments: [number, string][]; log: string[] };

/** The input of one tick: the scratch directory, the minute, how many rows are shelved, and the effects so far. */
export type TickAtInput = { dir: string; minute: number; count: number; seen: SeenEffects };
