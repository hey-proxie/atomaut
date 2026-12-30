import type { CapDecision } from "../../queue/rounds/queue-cap.types.ts";

/** What settling the planner's round at the cap decided: the decision it took, or the words that say why it could not be taken. */
export type CapSettled = Readonly<{ decided: CapDecision } | { refused: string }>;

/** Attaches the amended plan a deciding agent wrote, and gives the words that refuse it, or null. */
export type AttachAmended = () => Promise<string | null>;

/** What the ticket waits were read as: the pulls, their states, and whether the source knows them. */
export type TicketWaitRead = Readonly<{ pulls: ReadonlyMap<string, Readonly<Record<string, string>>>; states: ReadonlyMap<string, string>; known: boolean }>;

/** What a run's wait was read as: its state, its pulls, and how long it waited. */
export type EndedRead = Readonly<{ state: string | undefined; pulls: Readonly<Record<string, string>> | undefined; known: boolean; waited: number }>;

/** Which parts of a capped run are made. */
export type CappedRunOptions = { planner?: boolean; attaches?: boolean; reads?: boolean };
