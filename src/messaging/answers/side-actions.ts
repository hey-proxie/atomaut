/**
 * THE PRESSES THAT LEAVE A REQUEST ASKING (`later`, `forme`, `explain`, `stuck`).
 *
 * `forme` ("Do it for me") writes ONE ledger line, `{direction: "answer", step: FORME_STEP, via: "button", messageRef}`, which is the chairman's OK as `chairman:queue add` verifies it
 * (`verifyApproval`, ../session-queue.ts). It is NOT an answer: the label stays and `ceo` is not woken, because a press asks for a thing to be done and the request is still asking. The ASK itself is
 * still the liaison's `chairman:queue add`. The press is told, in plain words, that it is queued for his session, and never what the queue holds. A second press on the same message writes nothing.
 */

import type { Answered, Press, PressDependencies } from "../answers.types.ts";
import { FORME_STEP } from "../session-queue/approval.ts";
import { reply } from "./answer-reply.ts";
import { FORME_ALREADY, FORME_QUEUED } from "./answer-texts.ts";
import { ANSWER_DIRECTION } from "./answer-writes.ts";
import { orderLiaison } from "./liaison-order.ts";
import { snooze } from "./snooze.ts";

/**
 * A press that leaves the request asking. `action` is one of SIDE_ACTIONS.
 * @param dependencies the presses' shared dependencies
 * @param press the press, its request and the row it names
 */
export async function sideAction(dependencies: PressDependencies, press: Press, action: string): Promise<Answered> {
  if (action === "later") return snooze(dependencies, press);
  if (action === "forme") return doItForMe(dependencies, press);
  return orderLiaison(dependencies, { ...press, step: action as "explain" | "stuck" });
}

/**
 * `forme`: one ledger line that `chairman:queue add` accepts as his OK for the message the press sat under; the row is untouched, because a press is a request and not an answer.
 * @param dependencies the presses' shared dependencies
 * @param press the press, its request and the row it names
 */
function doItForMe(dependencies: PressDependencies, press: Press): Answered {
  const { ledger } = dependencies;
  const { accepted, request, ref, lines } = press;
  const again = lines.some((line) => line.direction === ANSWER_DIRECTION && line.step === FORME_STEP && line.messageRef === ref);
  if (again) return reply({ accepted, reason: "already-queued", request, text: FORME_ALREADY });
  ledger.append({ direction: ANSWER_DIRECTION, request, messageRef: ref, step: FORME_STEP, via: "button" });
  return reply({ accepted, reason: "queued-for-session", request, text: FORME_QUEUED });
}
