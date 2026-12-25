/**
 * The tier question of a decision run: a class's question is asked through `decide`, and the provider's answer decides whether the run starts at Sonnet.
 * Nothing here starts a process or reaches the tracker: the provider and the ticket port are handed in, and a run starts at Haiku when nothing asks.
 */
import type { Answer, DecisionDependencies, Question } from "../decisions/decision-provider.types.ts";
import { decide as decideDefault } from "../decisions/decision-provider.ts";
import type { BriefQuestion } from "../decision-run/brief.types.ts";
import type { DecisionClass, DecisionOrder } from "../decision-run/registry.types.ts";
import type { TicketPort } from "../ticket-port/port.ts";

type TierInput = Readonly<{ cls: DecisionClass; order: DecisionOrder; port: TicketPort; decide?: typeof decideDefault; decisionDeps?: DecisionDependencies }>;

/**
 * Whether the run starts at Sonnet rather than Haiku: it does when the class's tier question picked Sonnet or the provider answered it under its floor (low confidence is "ask the larger model").
 * An answer the floor replaced counts as unsure, since a provider that was never reached has no `asked`.
 * @param input the class of the order's cause, the order being served, its ticket port and the provider's seams
 */
export async function tierFor(input: TierInput): Promise<boolean> {
  try {
    return input.cls.tierQuestion === undefined ? false : await sonnetAnswered(input, input.cls.tierQuestion(input.order, input.port));
  } catch {
    return false;
  }
}

async function sonnetAnswered(input: TierInput, asked: BriefQuestion): Promise<boolean> {
  const decision = await (input.decide ?? decideDefault)("model-routing", { state: { cause: input.cls.cause, causeKey: input.order.causeKey }, questions: { tier: choiceQuestion(asked) },
    deps: { ...(input.decisionDeps ?? { host: {} }), id: input.order.causeKey } });
  return tierOf(decision.answers.tier);
}

function choiceQuestion(asked: BriefQuestion): Question {
  return { type: "choice", instructions: asked.text, criteria: Object.fromEntries(asked.allowed.map((value) => [value, value])), fallback: asked.default };
}

function tierOf(answer: Answer | undefined): boolean {
  if (answer === undefined) return false;
  const picked = /sonnet/i.test(String(answer.value));
  const unsure = answer.fellBack && answer.asked !== undefined;
  return picked || unsure;
}
