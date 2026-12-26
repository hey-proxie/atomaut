import type { Lane } from "../../ownership/lane-ownership.ts";
import type { OutsideArmPr } from "../../pulls/auto-arm-sweep-program.ts";

/** One pull request the verdict must leave alone: what the case is, the pull request, its armed state, and the reason it gives. */
export type LeftWithReasonCase = { what: string; pr: OutsideArmPr; armed: boolean | null; why: RegExp };

/** The function that receives one line of what a command says. */
export type MessageSink = (message: string) => void;

/** The exit status and the text a command printed, as a run of it in this process ends. */
export type RanCommand = { status: number; stdout: string; stderr: string };

/** The entry point of a command, which the test runs in this process. */
export type CommandEntry = () => unknown;

/** The lanes a pass is handed in place of the home checkout's file. */
export type PassedLanes = { lanes: Lane[] };

/** One step of a job in the auto-arm workflow, as the test reads it. */
export type WorkflowStep = { name?: string; id?: string; if?: string; uses?: string; run?: string; with?: Record<string, string>; env?: Record<string, string> };

/** One job of the auto-arm workflow, as the test reads it: its condition, its permissions and its steps. */
export type WorkflowJob = { if?: string; permissions?: Record<string, string>; steps: WorkflowStep[] };

/** The auto-arm workflow file, as the test reads it: its triggers and its jobs. */
export type WorkflowFile = { on: Record<string, unknown>; jobs: Record<string, WorkflowJob> };

/** A test of one workflow step: whether the step is the one it looks for. */
export type StepMatch = (step: WorkflowStep) => boolean;
