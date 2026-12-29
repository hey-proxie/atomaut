import type { Retried } from "../ticket-mode/held-plans/held-plans.types.ts";
import type { RunAtAnswer } from "../ticket-mode/session-asks/session-answers.types.ts";
import type { BoardClient } from "./board/board-client.types.ts";
import type { ToolAnswer } from "./protocol.types.ts";
import type { Arguments } from "./tool-arguments.types.ts";

/** What the action tools need: the board. */
export type ActionDependencies = Readonly<{ board: BoardClient }>;

/** The body the board's pause route takes: whether the board is to be paused. */
export type PausedBody = Readonly<{ paused: boolean }>;

/** The words an answer says about the board after a pause or an unpause, given how many runs are queued. */
export type PauseWording = (queued: number) => string;

/** One tool's run: what it does with the arguments of its call. */
export type ToolRun = (toolArguments: Arguments) => Promise<ToolAnswer>;

/** One run action: the ticket's key, the route's verb, and the words its answer starts with. */
export type RunActionSpec = Readonly<{ key: string; verb: string; done: string; timeoutMs?: number }>;

/** A verb that takes a run off the board, and the body it is posted with. */
export type TakeOff = Readonly<{ verb: "remove" | "dismiss"; body?: Readonly<{ who?: string }> }>;

/** The part of a queue answer that lists the model and effort it recorded for each key. */
export type QueueAnswerChoices = { choices?: unknown };

/** The model and the effort a queue call names, each when it is given. */
export type NamedModelAndEffort = Readonly<{ model?: string; effort?: string }>;

/** The model and the effort a queue is put on, both known. */
export type ModelAndEffort = Readonly<{ model: string; effort: string }>;

/** The one session ask the board lists for a run, which the answer is posted to. */
export type ListedAsk = Readonly<{ ask: string; run?: RunAtAnswer }>;

/** A Retry's answer, which says what it did with a held plan when the run had one. */
export type RetryRead = Readonly<{ retried?: Retried }>;
