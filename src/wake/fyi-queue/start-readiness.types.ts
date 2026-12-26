import type { sleepSync } from "../../ticket-mode/seat-prompt/context-reset.ts";
import type { CommandRunner } from "../index.types.ts";

/** What herdr says of one started agent: its status, and whether it reports `interactive_ready`. */
export type AgentFacts = { status: string; ready: boolean; };

/** The test a reading of an agent must pass for the gate to stop waiting on it. */
export type AgentReadingTest = (facts: AgentFacts) => boolean;

/** How long to wait on an agent, what reading counts as met, and how to pause between polls of herdr. */
export type AgentWatch = { met: AgentReadingTest; boundMs: number; sleep: typeof sleepSync; };

/** The outcome of waiting on an agent: met, or the last reading, which never met it. */
export type AgentWaitOutcome = { met: true; } | { met: false; last: string; };

/** One poll of an agent: its label, what it is waited for, whether the bound has gone by, and the pause between polls. */
export type AgentPollStep = { run: CommandRunner; label: string; met: AgentReadingTest; atBound: boolean; sleep: typeof sleepSync; };

/** One reading of a seat's state: the facts herdr gave, or `null` when it could not, and the text of that reading. */
export type LabelReadingState = { facts: AgentFacts | null; last: string; };
