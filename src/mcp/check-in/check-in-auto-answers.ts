// @ts-check
/** The part of `check_in` that lists the automatic answers since the last check-in, each with the call that overrules it (HEY-52). PURE. */
import type { ListedAnswer } from "../../ticket-mode/board-routes/run-changes-route.types.ts";
import { percent } from "../../ticket-mode/decisions/auto-answer.ts";
import { clockOf, oneLine } from "../cap.ts";
import type { CheckIn } from "./check-in-record.types.ts";

/** The most characters of a question's first line, and of an answer, that the concise words give; `detail: true` gives them whole. */
const WORDS = 160;

/**
 * The part's lines, none when nothing was answered. It is not cut to a size: an answer is listed once, so one left out would not be seen.
 *
 * @param record the check-in worked out
 * @param record.autoAnswers the answers, null when their record cannot be read
 */
export function autoAnswersPart({ autoAnswers }: CheckIn): string[] {
  if (autoAnswers === null) return ["Answered automatically: could not be read"];
  if (autoAnswers === undefined || autoAnswers.answers.length === 0) return [];
  const { since, answers } = autoAnswers;
  return [`Answered automatically since ${clockOf(since)} (${answers.length}), overrule what is wrong:`, ...answers.flatMap(answerLines)];
}

function answerLines(listed: ListedAnswer): string[] {
  const { key, question, answer, confidence, sources, overruledAt } = listed;
  const asked = oneLine(question.split("\n", 1)[0], WORDS);
  const line = `- ${key}: ${asked} => ${oneLine(answer.replaceAll("\n", " "), WORDS)} (${percent(confidence)} sure; from ${sources.join(", ")})`;
  return overruledAt === undefined ? [line, `  overrule: ${overruleCall(listed)}`] : [`${line}; overruled by a person`];
}

function overruleCall({ key, at, overruleBy }: ListedAnswer): string {
  if (overruleBy === "answer") return `POST /api/queue/${key}/answer {"answer":"<yours>"} (docs/answering-a-run.md)`;
  return `add_decision(key: "${key}", text: "Overrules the automatic answer of ${new Date(at).toISOString()}: <yours>")`;
}
