import type { StackMergeFacts } from "../../plugins/contracts/code-host/merge-queue.types.ts";

/** The head the board last asked the arm bot about, and when (the pool's clock). */
export type StackMergeAsk = Readonly<{ head: string; at: number }>;

/** What the board knows of one pull request when it decides whether to ask the arm bot to merge it. */
export type StackMergeStepInput = Readonly<{
  url: string;
  facts: StackMergeFacts;
  /** Whether the pull request is approved at the head the facts name, with no required check red or running there. */
  ready: boolean;
  /** The last time the board asked the arm bot about this pull request, if it did. */
  asked: StackMergeAsk | undefined;
  now: number;
}>;

/** What to do for one pull request: ask the arm bot to merge it, and the note the card shows for it (null: nothing to say). */
export type StackMergeStep = Readonly<{ ask: boolean; note: string | null }>;

/** The parts of a {@link StackMergeStepInput} a test changes: its facts, and the rest of the input. */
export type StackMergeOverrides = { facts?: Partial<StackMergeStepInput["facts"]> } & Partial<Omit<StackMergeStepInput, "facts">>;
