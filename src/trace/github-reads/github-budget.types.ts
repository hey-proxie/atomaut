import type { conditionalReader } from "./conditional-github-reads.ts";
import type { Validators } from "./conditional-github-reads.types.ts";
import type { Gh } from "./github-events.types.ts";

/** The rate-limit reading of a reply: what is left of its pool, and the pool's name when the reply names one. */
export type RateReading = { remaining: number; resource: string | null; } | null;

/** A runner of `gh api`: it takes the arguments and gives the text of the reply. */
export type GhRunner = (commandArguments: string[]) => string;

/** Keeps the rate reading of a reply. */
export type KeepRate = (rate: RateReading) => void;

/** The options of a metered `gh api`: the kept validators, the clock, and the runner. */
export type MeteredOptions = { held?: Validators; now?: number; run?: GhRunner; };

/** A metered `gh api`: called with the arguments, it answers with the reply, and keeps what it read of the rate limit and the validators. */
export type MeteredGh = ((commandArguments: string[]) => any) & { rate: RateReading; first: RateReading; validators: { unchanged: (path: string) => boolean; forget: (path: string) => void; }; };

/** The inputs of one reply: the conditional reader, the runner, and the keeper of the rate reading. */
export type ReplyOptions = { reader: ReturnType<typeof conditionalReader>; run: GhRunner; keep: KeepRate; };

/** The inputs of an ask made with the validators: the runner, the paths answered 304, and the keeper of the rate reading. */
export type AskOptions = { run: GhRunner; answered304: Set<string>; keep: KeepRate; };

/** A failed `gh api` call as it is thrown: its standard output, when it had one. */
export type FailedCall = { stdout?: string; };

/** A `gh` that also says the rate limit of its last reply. */
export type RatedGh = ((commandArguments: string[]) => any) & { rate?: RateReading; };

/** A budgeted `gh`: the counts of its calls, and the stop that ended it, if one did. */
export type BudgetedGhCounters = { calls: number; stopped: BudgetStop; };

/** The budgeted `gh`: called with the arguments, and counting its calls and its stop. */
export type BudgetedGh = ((commandArguments: string[]) => any) & BudgetedGhCounters;

/** The inputs of a budgeted `gh`: the reader of its replies, the budget, the floor, the pacing, the pause and the clock. */
export type BudgetedOptions = { gh: RatedGh; budget: number; floor?: number; gapMs?: number; pause?: (ms: number) => void; clock?: () => number; };

/** Why a budgeted run stopped: the reason, and what it says. */
export type BudgetStop = { reason: "budget" | "floor" | "failure"; message: string; } | null;

/** The state of a budgeted run: when its last call ended, and the stop that ended it. */
export type BudgetState = { lastEnd: number | null; stopped: BudgetStop; };

/** One call of a budgeted run: its reader, its counter, its state, and its limits. */
export type BudgetCall = {
  gh: Gh & { rate?: RateReading; };
  counted: Gh & { calls: number; };
  state: BudgetState;
  limits: { budget: number; floor: number; gapMs: number; pause: (ms: number) => void; clock: () => number; };
};

/** The inputs of a retry: the call's arguments, how many tries were made, and the call. */
export type RetryAttempt = { commandArguments: string[]; tried: number; call: BudgetCall; };

/** The inputs of the line that says what a run costs before its first call. */
export type BudgetLineInput = { budget: number; floor?: number; gapMs?: number; };

/** The GitHub reading and its budget, for the footer of a run. */
export type GithubSummaryInput = { github: { calls: number; read: number; added: number; remaining: { first: number | null; last: number | null; }; stopped: { reason: string; message: string; } | null; named?: { unread: number; failed: { subject: string; message: string; }[]; }; }; budget: number; unread: number; };
