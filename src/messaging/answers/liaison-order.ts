/**
 * `explain` and `stuck` each send the LIAISON one order, through a port (`orders`): this module queues nothing itself, and the one file that may queue is `converse.ts`.
 * When the liaison's queue refuses, `converse.ts` queues it for `ceo` (the chairman's order, a11ign/a11ign#3538) and the press is told so in plain words (`told`); when neither
 * takes it the press is told nothing was sent. **The chairman never reads a queue's refusal or an error's text here:** they go to the ledger (`error`), which is where they are kept.
 */

import type { Answered, AnswerLedger, OrderPress, Orders, OrderSend, PressDependencies } from "../answers.types.ts";
import { RECIPIENT } from "../converse.ts";
import { describeError } from "../ledger/ledger.ts";
import type { LedgerLine } from "../ledger/ledger.types.ts";
import { reply } from "./answer-reply.ts";
import { askOf, ORDER_LOST, quoted } from "./answer-texts.ts";
import { ANSWER_DIRECTION } from "./answer-writes.ts";

/**
 * The order to the liaison, recorded when it is queued and a failure recorded as one: a press that failed is retried by the next, and one that
 * succeeded is not repeated. A walk's step is `walkStep`: it is asked ONCE PER STEP, because a step that was not seen is sent again under a message of its own, and its order names the step.
 * @param dependencies the presses' shared dependencies
 * @param press the press, its request, and the step the order is about
 */
export async function orderLiaison(dependencies: PressDependencies, press: OrderPress): Promise<Answered> {
  const { orders, ledger } = dependencies;
  const { accepted, request, ref, name, lines, sent, step, walkStep } = press;
  if (wasAskedBefore(lines, press)) return reply({ accepted, reason: "already-asked", request, text: `The liaison already has that for ${name}. Nothing was sent again.` });
  if (orders === undefined) return reply({ accepted, reason: "no-liaison", request, text: "I cannot reach the liaison from here. Nothing was sent." });
  const lead = orderLead(press);
  const result = await sendOrder(orders, { lead, sent, ref });
  if (!result.queued) return refusedOrder(ledger, press, result.say);
  ledger.append({ direction: ANSWER_DIRECTION, request, messageRef: ref, step, via: "button", handoff: result.handoff, taker: result.taker ?? RECIPIENT, ...(walkStep !== undefined && { walkStep }) });
  if (result.told) return reply({ accepted, reason: "asked-fallback", request, text: result.told });
  return reply({ accepted, reason: "asked", request, text: step === "explain" ? `Asked the liaison for more on ${name}.` : `Told the liaison you are stuck at ${name}.` });
}

/**
 * Whether the order of this step was already recorded: for a walk's step, the step's own number, otherwise the message.
 * @param lines the ledger's lines
 * @param press the press, its request, the step and where it is
 */
function wasAskedBefore(lines: LedgerLine[], press: OrderPress): boolean {
  const { request, step, ref, walkStep } = press;
  return lines.some((line) => line.direction === ANSWER_DIRECTION && line.request === request && line.step === step
    && (walkStep === undefined ? line.messageRef === ref : line.walkStep === walkStep));
}

function orderLead({ step, name, walkStep, stepCount }: OrderPress): string {
  const where = walkStep === undefined ? name : `step ${walkStep} of ${stepCount} of ${name}`;
  return step === "explain" ? `the chairman asked for more on ${where}` : `the chairman is stuck at ${where}`;
}

/**
 * The failed order, recorded in the ledger, and the press told that nothing was sent.
 * @param ledger the ledger the presses write
 * @param press the press, its request and the step that failed
 * @param say the queue's words for the failure, kept in the ledger only
 */
function refusedOrder(ledger: AnswerLedger, press: OrderPress, say: string): Answered {
  const { accepted, request, ref, step } = press;
  ledger.append({ direction: ANSWER_DIRECTION, request, messageRef: ref, step: "failed", failedStep: step, via: "button", error: say });
  return reply({ accepted, reason: "order-refused", request, text: ORDER_LOST });
}

async function sendOrder(orders: Orders, { lead, sent, ref }: OrderSend): ReturnType<Orders["liaison"]> {
  try {
    return await orders.liaison({ text: `${lead}:\n\n${quoted(askOf(sent))}`, messageRef: ref });
  } catch (error) {
    return { queued: false, say: describeError(error), handoff: null, taker: null, told: null };
  }
}
