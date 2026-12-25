import type { readAgents } from "./agents/herdr-agents.ts";

/** What a tick's run came to: its exit status, and how many wakes it made. */
export type RunOutcome = { exit: number; wakes: number };

/** One pane dialog to order: its owner, its text, the roster it is read against, and the queue it is sent to. */
export type PaneDialogOrder = { owner: string; text: string; roster: NonNullable<ReturnType<typeof readAgents>>; queue: string };

/** A census record, which a phase may name. */
export type PhaseRecord = { phase?: string };

/** The input `wake` is given on its standard input. */
export type WakeCommandOptions = { input: string };
