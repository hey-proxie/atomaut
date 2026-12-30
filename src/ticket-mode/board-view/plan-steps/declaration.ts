// @ts-check
/**
 * Reading what a pull request or a run declares of a plan's steps: `step <N> of <M>`, a range that remains, a pass of a step that repeats.
 */
import type { PlanStep, RemainingRange, RepeatingStep } from "../plan-steps.types.ts";

/** `step <N> of <M>`, as the ticket's plan numbers its steps and the brief tells a worker to word the `Partial:` line. */
export const STEP_WORDS = /\bstep\s+(\d+)\s+of\s+(\d+)\b/i;

/** Words that, straight after `step <N> of <M>`, say step N is still to come, as `step 2 of 2 continues after this merges` does (HEY-191). */
const STILL_TO_COME = /^\s+(?:(?:still\s+)?(?:continues?|remains?)|is\s+(?:left|next))\b/i;

/** `step <N> of`, with or without a total after it. */
const STEP_OF = /\bstep\s+(\d+)\s+of\b/i;

/** `pass <N> of step <S> (repeats)`, a pass of a step the plan repeats. It has no `of <M>` after the step number, so neither {@link STEP_WORDS} nor {@link stepNumberNamed} reads it as a numbered step. */
const REPEAT_WORDS = /\bpass\s+(\d+)\s+of\s+step\s+(\d+)\s+\(repeats\)/i;

/** A body's line that declares `label` with a colon, as `pr:open` reads `Partial:` (`pr-open-ticket.ts`): optionally a list bullet and bold, and the words after it. */
const declarationLine = (label: string): RegExp => new RegExp(String.raw`^\s*(?:[-*]\s+)?(?:\*\*|__)?${label}:(?:\*\*|__)?[ \t]*(\S.*)$`, "m");

const PARTIAL_LINE = declarationLine("Partial");

const PART_OF_LINE = declarationLine("Part-of");

/**
 * The step a pull request's body says it finishes: the first `step <N> of <M>` on its `Partial:` line, or null when the body has no such line or the line names no step (A11-175). A body with no
 * `Partial:` line is a pull request that finishes its ticket, and one with a `Partial:` line that names no step is one the reviewer holds to the whole ticket as before. PURE.
 * @param body the body of the pull request
 */
export function partialStepOf(body: string): PlanStep | null {
  const declared = partialLineOf(body);
  return declared === null ? null : stepNamed(declared);
}

/** The words of the `Partial:` line in `body`, or null when it has none. PURE. */
export const partialLineOf = (body: string): string | null => PARTIAL_LINE.exec(body)?.[1] ?? null;

/** The step the `Part-of: step K of M` line of `body` says the pull request is part of (HEY-323), or null when it has no such line or the line names no possible step. PURE. */
export function partOfStepOf(body: string): PlanStep | null {
  const declared = PART_OF_LINE.exec(body)?.[1];
  return declared === undefined ? null : stepWritten(declared);
}

/**
 * The step a `partial` declaration says finished: the first `step <N> of <M>` in it, any case, or the step before it when those words say it is still to come ({@link STILL_TO_COME}, and only for N of 2 or more, since no step 0 finishes).
 * Null when it names none or names an impossible one (a step 0, or one past the last). PURE.
 */
export function stepNamed(partial: string): PlanStep | null {
  const found = STEP_WORDS.exec(partial);
  if (found === null) return null;
  const written = stepIn(found);
  if (written === null || written.step < 2) return written;
  const isToCome = STILL_TO_COME.test(partial.slice(found.index + found[0].length));
  return isToCome ? { step: written.step - 1, of: written.of } : written;
}

/** The first `step <N> of <M>` in `words` as it is numbered, or null when there is none or it is impossible. PURE. */
export function stepWritten(words: string): PlanStep | null {
  const found = STEP_WORDS.exec(words);
  return found === null ? null : stepIn(found);
}

/** The step `found`, a match of {@link STEP_WORDS}, numbers, or null when it is impossible. PURE. */
function stepIn(found: RegExpExecArray): PlanStep | null {
  const [step, of] = [Number(found[1]), Number(found[2])];
  return step >= 1 && step <= of ? { step, of } : null;
}

/** `steps <N>-<M>`, `steps <N>–<M>`, `steps <N> to <M>` or `steps <N> through <M>`, optionally followed by `of <K>`: the steps a declaration says remain (HEY-225). */
const RANGE = String.raw`\bsteps\s+(\d+)\s*(?:-|–|—|to|through)\s*(\d+)\b(?:\s+of\s+(\d+)\b)?`;

/** A range with `remain` or `left` straight after it (`steps 3-5 remain`) or `remaining:` straight before it: a range that says steps are done (`steps 2-3 merged`) is not read as remaining. */
const RANGE_WORDS = [new RegExp(String.raw`${RANGE}[\s,:;()]*(?:still\s+)?(?:remain\w*|left)\b`, "i"), new RegExp(String.raw`\bremain\w*\s*:?\s*${RANGE}`, "i")];

/** The range of remaining steps the declaration `partial` is counted by (HEY-225), so a step read from it is named by the words and not counted: only one whose words name no step with `step <N> of`, which says the step it finished itself. PURE. */
export const rangeCounting = (partial: string): RemainingRange | null => (STEP_OF.test(partial) ? null : remainingRangeOf(partial));

/** Whether a range ending at `to` fits a plan of `of` steps, or one whose size the words do not give (`of` null). PURE. */
const isEndingWithin = (of: number | null, to: number): boolean => of === null || of >= to;

/**
 * The range of steps a `partial` declaration says remain, `steps 3-5 remain`: the first such range in it, any case, or null when it has none or an impossible one (it starts before step 2, ends before it starts, or its `of <K>` is less than its end). A
 * range says step `from - 1` finished, and that the plan has at least `of ?? to` steps (HEY-225). PURE.
 */
export function remainingRangeOf(partial: string): RemainingRange | null {
  const found = RANGE_WORDS.map((words) => words.exec(partial)).find((each) => each !== null);
  if (found === undefined || found === null) return null;
  const [from, to, of] = [Number(found[1]), Number(found[2]), found[3] === undefined ? null : Number(found[3])];
  return from >= 2 && to >= from && isEndingWithin(of, to) ? { from, to, of } : null;
}

/** The pass of a repeating step a `partial` declaration names, `pass <N> of step <S> (repeats)` in any case and anywhere in it, or null when it names none. PURE. */
export function repeatingStepOf(partial: string): RepeatingStep | null {
  const found = REPEAT_WORDS.exec(partial);
  return found === null ? null : { pass: Number(found[1]), step: Number(found[2]) };
}

/** The words that follow the pass marker in `words`, or nothing when `words` holds no marker. PURE. */
export function wordsAfterPass(words: string): string {
  const found = REPEAT_WORDS.exec(words);
  return found === null ? "" : words.slice(found.index + found[0].length);
}

/** Whether the declaration `partial` has `step <N> of <M>` words that name no step of a plan, such as `step 3 of 2`. PURE. */
export const isNamingImpossibleStep = (partial: string): boolean => stepNamed(partial) === null && STEP_WORDS.test(partial);

/** The number of steps the plan has, as the declaration `partial` and the record `steps` give it: the declaration's `of`, else its range's, else the record's, else `planSteps`; 0 when none does. PURE. */
export const planSizeOf = (partial: string, steps: readonly PlanStep[], planSteps: number | undefined): number => {
  const range = rangeCounting(partial);
  return stepNamed(partial)?.of ?? range?.of ?? steps.at(-1)?.of ?? planSteps ?? range?.to ?? 0;
};

/** The step the declaration `partial` says finished, in the words it names it in: `step <N> of <M>`, `step <N> of`, or the step before a range of remaining ones (`steps 3-5 remain` finished step 2); null when it names none. PURE. */
export const finishedStepOf = (partial: string): number | null => {
  const range = rangeCounting(partial);
  return stepNamed(partial)?.step ?? stepNumberNamed(partial) ?? (range === null ? null : range.from - 1);
};

/**
 * The first `step <N> of` a declaration names without a total, such as `step 2 of the plan`: the words the brief tells a worker to write, cut short. A bare `step 2` is not read, since
 * `step 2 remains` and `step 2 done` say opposite things. Null when it names none.
 * @param partial the declaration whose step is read
 */
export const stepNumberNamed = (partial: string): number | null => {
  const found = STEP_OF.exec(partial);
  return found === null ? null : Number(found[1]);
};
