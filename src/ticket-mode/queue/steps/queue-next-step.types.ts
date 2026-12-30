import type { MergedStep, PlanStep, StepBase } from "../../board-view/steps/plan-steps.types.ts";
import type { Continues, Entry } from "../queue-entries-and-outcomes.ts";
import type { RequeueWhy } from "../run-log.types.ts";

/** What a person's Queue does with a finished run whose partial pull requests merged: `step` is a numbered step of the plan left to queue; `remains` is work queued with the declaration's words (no step the board can count, or, with `part`, a further part of that step); `refused` is why nothing is queued. */
export type Continuation = Readonly<Continues | { step: MergedStep } | { refused: string }>;

/** A queued step the board runs next, with the entry it is for. */
export type NextStepRun = { entry: Entry; step: MergedStep };

/** A part of a step the board runs next, with the entry it is for and what it continues. */
export type NextPartRun = { entry: Entry; part: PlanStep; continues: Continues };

/** A step that counts once it merged. */
export type CountedStep = Readonly<{ counted?: true }>;

/** A merged step, or a continuation, that starts the next run. */
export type MergedStepRef = Readonly<{ step: MergedStep }>;

/** A continuation queued for a run, and when, with the reason for it if any. */
export type QueuedContinuation = Readonly<{ key: string; continues: Continues; now: number; why?: RequeueWhy }>;

/** A step queued for a run, and when, on the base it starts from if any. */
export type QueuedNextStep = { step: MergedStep; now: number; base?: StepBase };

/** The step a run starts for, and the base it starts on, if it has one. */
export type NextStepStart = Readonly<{ step: MergedStep | null; base: StepBase | undefined }>;

/** The work a run has merged: its pull requests, the step it is on, and what remains. */
export type MergedWork = Readonly<{ prs: string[]; step: PlanStep | null; remaining: string }>;
