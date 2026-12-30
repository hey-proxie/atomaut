import type { MergedStep, RunPass } from "../../board-view/steps/plan-steps.types.ts";
import type { Entry } from "../queue-entries-and-outcomes.ts";

/** What the sweep does with a finished pass: queues the pass after `pass` or the step after the loop, or hands the run to a person with `handedBack`. `said` is the line for the board's log. */
export type PassDue = Readonly<{ entry: Entry; said: string }> & Readonly<{ pass: RunPass } | { step: MergedStep } | { handedBack: string }>;

/** A run handed back with its text, and when. */
export type HandedBackAt = Readonly<{ handedBack: string; now: number }>;

/** A continuation the board refused to queue, with the sentence that says why. */
export type RefusedContinuation = { refused: string };

/** What a test pass is checked with: fields for the run, and fields for its outcome. */
export type CheckedOptions = Readonly<{ over?: Record<string, unknown>; outcome?: Record<string, unknown> }>;
