/**
 * A step the merged body calls a part and the run's own outcome says is finished (HEY-530): a worker can correct the body after its pull request merged, or never reach it, and the next run was then sent back to the step it had finished.
 */
import type { PullDeclared } from "../../board-view/pull-requests/pull-declared.types.ts";
import type { PlanStep } from "../../board-view/steps/plan-steps.types.ts";
import { stepNamed } from "../../board-view/steps/plan-steps/declaration.ts";
import type { Entry } from "../queue-entries-and-outcomes.ts";
import type { Mention, OutcomeFinished } from "./queue-part-finished.types.ts";

/** `step <N>`, with or without `of <M>`. */
const MENTION = /\bstep\s+(\d+)(?:\s+of\s+(\d+))?\b/gi;

/** Straight after a mention: it says that step is finished. */
const SAID_FINISHED = /^\s+(?:(?:is|was|has been|now)\s+)?(?:built|done|finished|merged|completed?)\b(?!\s*\?)/i;

/** Straight before a mention: the words are about a piece of the step, or about a time that has not come. */
const NOT_THE_STEP = /\b(?:of|once|when|until|if|unless|whether)\s+(?:the\s+)?$/i;

/**
 * `declared`, or the step recorded finished where the merged bodies call it a part and the outcome of `entry` says it is finished. The last step is left alone, since only a body completes a ticket. PURE.
 * @param declared what the run's merged bodies declare
 * @param entry the finished run, with its outcome and its `partial` as the outcome has it
 */
export function finishedByOutcome(declared: PullDeclared, entry: Entry): OutcomeFinished {
  const part = declared.kind === "partial" ? declared.partOf : undefined;
  if (part === undefined || part.step === part.of) return { declared, words: null };
  const words = finishingWords(entry, part);
  if (words === null) return { declared, words };
  return { declared: { kind: "partial", remains: `step ${part.step} of ${part.of} finished: the run's outcome says so`, urls: declared.urls }, words };
}

/** The words of the outcome of `entry` that say the step `part` is finished, or null: its `partial` when that names that step, else what a `checked` outcome with work left says ({@link wordsLeftSaying}). PURE. */
function finishingWords(entry: Entry, part: PlanStep): string | null {
  const { partial, outcome } = entry;
  if (partial !== undefined) {
    const named = stepNamed(partial);
    return named?.step === part.step && named.of === part.of ? partial : null;
  }
  const isWorkLeft = outcome?.kind === "checked" && outcome.finished === false;
  return isWorkLeft ? wordsLeftSaying([outcome.left, outcome.who].filter((text) => text !== undefined), part) : null;
}

/** The first of `texts` that names a step, when it says the step `part` is finished, or null. PURE. */
function wordsLeftSaying(texts: readonly string[], part: PlanStep): string | null {
  for (const words of texts) {
    const said = doesSayFinished(words, part);
    if (said !== null) return said ? words : null;
  }
  return null;
}

/**
 * Whether the words of a `checked` outcome say the step `part` is finished, or null when they name no step: it is said to be built, done, finished, merged or complete, or the first step they name as still to do is the one after it. PURE.
 * @param words the outcome's `left` or `who`
 * @param part the step the merged body calls a part
 */
function doesSayFinished(words: string, part: PlanStep): boolean | null {
  const mentions = mentionsIn(words);
  if (mentions.length === 0) return null;
  if (mentions.some(({ of }) => of !== null && of !== part.of)) return false;
  if (mentions.some(({ step, isFinished }) => step === part.step && isFinished)) return true;
  const next = mentions.find(({ isFinished }) => !isFinished);
  return mentions.every(({ step }) => step !== part.step) && next?.step === part.step + 1 && next.of === part.of;
}

/** Every step `words` name, emphasis ignored. PURE. */
function mentionsIn(words: string): Mention[] {
  const plain = words.replaceAll(/[*_`]/g, "");
  return plain.matchAll(MENTION).map((found) => ({
    step: Number(found[1]),
    of: found[2] === undefined ? null : Number(found[2]),
    isFinished: SAID_FINISHED.test(plain.slice(found.index + found[0].length)) && !NOT_THE_STEP.test(plain.slice(0, found.index)),
  })).toArray();
}
