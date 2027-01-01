// @ts-check
import type { Decided } from "../decisions/auto-answer.types.ts";
import { firstLine } from "../decisions/auto-answer/first-line.ts";
import { decide } from "../decisions/auto-answer/reply.ts";
import type { Asking } from "./answer-question.types.ts";
import { barredQuestion, barredText } from "./never.ts";

/**
 * What the answerer comes to on a question, on a live run and in a replay alike: parked without the model being asked when the never list bars the question, parked when its answer is barred, under the threshold,
 * does not cite the source it must, or cannot be had, else answered.
 * @param asked the question, what it is read against, and what it is asked with
 */
export async function answerQuestion(asked: Asking): Promise<Decided> {
  const barred = barredQuestion(asked);
  return barred === null ? askAndDecide(asked) : { parked: barred };
}

async function askAndDecide(asked: Asking): Promise<Decided> {
  try {
    return unlessBarred(unlessUncited(await decideOn(asked), asked), asked);
  } catch (error) {
    return { parked: `the answerer could not be asked (${firstLine(error)})` };
  }
}

async function decideOn({ question, sources, prompt, ask, model, threshold }: Asking): Promise<Decided> {
  const reply = await ask(prompt(question, sources), model);
  return decide(reply, sources, threshold);
}

/**
 * An answer to a reviewer may not rest on the worker's own words: the pull request's description is one of its sources, and the worker under review writes it (HEY-663).
 * @param decided what the reply came to
 * @param asked the question as it was asked: its `evidence` is the source the answer must cite
 */
function unlessUncited(decided: Decided, asked: Asking): Decided {
  const { evidence } = asked;
  if (evidence === null || "parked" in decided || decided.answered.sources.some(({ label }) => label === evidence)) return decided;
  return { parked: `the answerer did not cite ${evidence}, and the rest may be the worker's own words` };
}

function unlessBarred(decided: Decided, asked: Asking): Decided {
  if ("parked" in decided) return decided;
  const barred = barredText(decided.answered.answer, { what: "the answer", against: asked });
  return barred === null ? decided : { parked: barred };
}
