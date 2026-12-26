// @ts-check

/** The Stop hook mark a planner round leaves: the lines it added to the decisions file. */
export type RoundMark = { added: string[] };

/** What the worker round after a planner round is given: its brief, and the Stop mark left for it, when one is. */
export type WorkerRoundBrief = { brief: string; mark: RoundMark | null };
