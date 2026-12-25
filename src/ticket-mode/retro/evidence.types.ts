import type { OutcomeRecord } from "../outcomes/outcome-record.ts";
import type { RunEvent } from "../queue/run-log.ts";

/** One thing that went wrong in a run: the run, when, what kind of signal it is, and its text. */
export type RetroItem = Readonly<{ run: string; at: number; source: string; text: string }>;

/** The source and text one run-log event gives the retro, or what it gives when it is read. */
export type ItemText = Readonly<{ source: string; text: string }>;

/** What the retro reads: the outcome records of the runs, each ticket's run events, and when the retro\x27s window starts, in ms. */
export type EvidenceInput = Readonly<{ records: readonly OutcomeRecord[]; runLog: Readonly<Record<string, readonly RunEvent[]>>; since: number }>;

/** One run-log event being read into the retro, with the records and the items it is read against. */
export type EvidenceNote = { ticket: string; event: RunEvent; runsOf: Map<string, OutcomeRecord[]>; byRepo: Map<string, RetroItem[]> };

/** The run log\x27s \`round\` events: a round and what started it. */
export type RoundEvent = Extract<RunEvent, { kind: "round" }>;

/** The run log\x27s \`cap\` events: what the board did at the round cap. */
export type CapEvent = Extract<RunEvent, { kind: "cap" }>;

/** The run log\x27s \`standoff\` events: what the board did with a stand-off. */
export type StandoffEvent = Extract<RunEvent, { kind: "standoff" }>;

/** The run log\x27s \`finished\` events: how a run ended. */
export type FinishedEvent = Extract<RunEvent, { kind: "finished" }>;

/** The run log\x27s \`verdict\` events: what a reviewer answered on a pull request. */
export type VerdictEvent = Extract<RunEvent, { kind: "verdict" }>;

/** The run log\x27s \`rereview\` events: what a re-review of a pull request answered. */
export type RereviewEvent = Extract<RunEvent, { kind: "rereview" }>;
