/**
 * THE THREE WRITES AN ANSWER MAKES, each recorded in the ledger the moment it succeeds, so a failure between two is resumed by the next press. The label steps are last (./answers.ts says why).
 */

import type { AnswerLedger, PressDependencies, StepLineFields, WriteStepsRequest, Writing } from "../answers.types.ts";
import { describeError } from "../ledger/ledger.ts";
import { NEEDS_CHAIRMAN } from "../sources/requests.ts";
import { answerComment } from "./answer-texts.ts";

/** The three writes, in the order they are made. Pinned by the test: the label steps are last. */
export const STEPS = Object.freeze(["comment", "remove-label", "set-answer"]);

export const ANSWER_DIRECTION = "answer";

/**
 * Does the steps `done` lacks, each recorded the moment it succeeds. A GitHub failure is recorded and returned, never thrown: the update
 * is already in the ledger (at-most-once), so the chairman is told and the next press resumes from the last recorded step.
 * Resolves to the step that failed, or null.
 * @param dependencies the presses' shared dependencies
 * @param writing the row, the request and its message, the steps done, and the option or the reply's text
 */
export async function carryOut(dependencies: PressDependencies, writing: Writing): Promise<string | null> {
  const { request, ref, done, option } = writing;
  const via = option ? "button" : "reply";
  const writes = writesOf(dependencies, writing);
  return writeSteps(dependencies.ledger, { request, ref, via, option, writes, steps: STEPS.filter((candidate) => !done.has(candidate)) });
}

function writesOf({ github, answerLabel, now }: PressDependencies, writing: Writing) {
  const { row, ref, option, text } = writing;
  const isoNow = () => new Date(now()).toISOString();
  return {
    comment: () => github.comment(row, answerComment({ ref, at: isoNow(), option, text })),
    "remove-label": () => github.removeLabel(row, NEEDS_CHAIRMAN),
    "set-answer": () => github.addLabel(row, answerLabel),
  };
}

async function writeSteps(ledger: AnswerLedger, { request, ref, via, option, steps, writes }: WriteStepsRequest): Promise<string | null> {
  for (const step of steps) {
    try {
      await writes[step as keyof typeof writes]();
    } catch (error) {
      ledger.append({ direction: ANSWER_DIRECTION, request, messageRef: ref, step: "failed", failedStep: step, via, error: describeError(error) });
      return step;
    }
    stepLine(ledger, { request, ref, step, via, option: option?.id ?? null });
  }
  return null;
}

function stepLine(ledger: AnswerLedger, { request, ref, step, via, option }: StepLineFields) {
  ledger.append({ direction: ANSWER_DIRECTION, request, messageRef: ref, step, via, option });
}
