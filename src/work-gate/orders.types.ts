/** One agent of herdr's listing: its label and its status. */
export type AgentListing = { label: string; status: string; };

/** The open rows waiting on one date, with their numbers. */
export type DateWaitGroup = { date: string; numbers: number[]; };

/** The open rows waiting on one session's answer, with their numbers. */
export type SessionWaitGroup = { session: string; numbers: number[]; };

/** An open row blocked on other rows: its number, and the numbers it waits on. */
export type BlockedWait = { number: number; on: number[]; };

/** The open rows grouped by what they wait on, and how many waits there are in all. */
export type WaitingBreakdown = { dates: DateWaitGroup[]; blocked: BlockedWait[]; answers: SessionWaitGroup[]; total: number; };

/** The orders that were delivered to the tick's output, and how many actions were performed. */
export type ActionsPerformed = { delivered: any[]; performed: number; };

/** The part of a ready-flip action that decides whether its draft is held: the pull request, its repository and the holders on it. */
export type ReadyFlipAction = { pr: number; repo?: string; holders?: readonly string[] };

/** A row the gate shelved, with its repository key when it has one, and the reason it was shelved. */
export type ShelvedRow = { number: number; repoKey?: string; reason: string; };

/** Whether the drain marker is set, and the rows the gate shelved. */
export type WithheldReport = { drain: boolean; blocked: ShelvedRow[]; };
