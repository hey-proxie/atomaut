import type { Lane } from "../ownership/lane-ownership.ts";
import type { deliberateRefusalVerdict } from "../decisions/deliberate-refusal.ts";
import type { Run } from "../arm-pr/code-host-reads.types.ts";
import type { defaultSleep } from "../arm-pr/arm-merge.ts";
import type { readPr } from "../arm-pr/pr-reads.ts";

/** A line the command says, through a seam a test can replace. */
export type LineSink = (line: string) => void;

/** The seams the command runs through: the arguments, the environment, and the seams a test replaces. */
export type ArmSeams = {
  argv: string[]; env: Record<string, string | undefined>; run?: Run;
  sleep?: typeof defaultSleep; log?: LineSink; error?: LineSink;
  lanes?: { lanes: Lane[]; } | null;
  deliberate?: typeof deliberateRefusalVerdict;
};

/** The pull request one arm works on: its number, repository, what was read, and the seams. */
export type ArmTarget = {
  number: string; repo: string; read: ReturnType<typeof readPr>; run?: Run;
  sleep: typeof defaultSleep; log: LineSink; error: LineSink;
  lanes: { lanes: Lane[]; } | null; deliberate?: ArmSeams["deliberate"];
};

/** Whether a pull request may be armed, and the reason. */
export type ArmDecision = { arm: boolean; reason: string; };

/** What the arm step did: whether the arm was granted, and why it was or was not needed. */
export type ArmOutcome = { armed: boolean; reason: string; };

/** An authorship verdict that stops the arm, with its kind and the reason it was given. */
export type AuthorshipRefusal = { kind: string; why: string; };

/** The inputs of the labelling step that runs after the arm. */
export type LabelAfterArmInput = { number: string; repo: string; prBody: string | null; run?: Run; error: LineSink; };

/** The inputs of the step that finishes an arm: the labelling, and the jump's own failure. */
export type FinishArmingInput = {
  number: string; repo: string; prBody: string | null;
  outcome: ArmOutcome; jumpFailure: string | null;
  run?: Run; error: LineSink;
};

/** The inputs that describe a labelling failure: the pull request, the outcome of the arm, and the labelling's own inputs. */
export type LabelFailureInput = { number: string; repo: string; prBody: string | null; run?: Run; outcome: ArmOutcome; };
