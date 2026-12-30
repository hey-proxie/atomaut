// @ts-check
import type { Decided } from "../decisions/auto-answer.types.ts";
import { firstLine } from "../decisions/auto-answer/first-line.ts";
import { answerPrompt } from "../decisions/auto-answer/prompt.ts";
import { decide } from "../decisions/auto-answer/reply.ts";
import type { Asking } from "./answer-question.types.ts";
import { barredQuestion, barredText } from "./never.ts";

/**
 * What the answerer comes to on a question, on a live run and in a replay alike: parked without the model being asked when the never list bars the question, parked when its answer is barred, under the threshold,
 * or cannot be had, else answered.
 * @param asked the question, what it is read against, and what it is asked with
 */
export async function answerQuestion(asked: Asking): Promise<Decided> {
  const barred = barredQuestion(asked);
  return barred === null ? askAndDecide(asked) : { parked: barred };
}

async function askAndDecide(asked: Asking): Promise<Decided> {
  try {
    return unlessBarred(await decideOn(asked), asked);
  } catch (error) {
    return { parked: `the answerer could not be asked (${firstLine(error)})` };
  }
}

async function decideOn({ question, sources, ask, model, threshold }: Asking): Promise<Decided> {
  const prompt = answerPrompt(question, sources);
  const reply = await ask(prompt, model);
  return decide(reply, sources, threshold);
}

function unlessBarred(decided: Decided, asked: Asking): Decided {
  if ("parked" in decided) return decided;
  const barred = barredText(decided.answered.answer, { what: "the answer", against: asked });
  return barred === null ? decided : { parked: barred };
}
