/**
 * **A REQUEST WHOSE BRIEF HAS A `Steps:` LIST IS WALKED (a11ign/a11ign#3425), AND ITS PRESSES GO TO `walk.ts`.** `done` there is not the answer: it reads the step's `Verify:` and moves the walk on, and only
 * the last verified step makes the three writes. `stuck` orders the liaison ONCE PER STEP (not once per message, since a step that was not seen is sent again under a new one), `later` and `explain`
 * are as they are, and a TYPED REPLY under a walk is conversation and never the answer (it goes to the liaison, B3): a sentence must not finish a procedure. Without a `readers` to verify with, a
 * procedure is refused and nothing is written, because a Done that resolved the request unread would be the echo the walk exists to prevent.
 */

import type { Answered, PressDependencies, WalkPress, Walks } from "../answers.types.ts";
import type { Accepted } from "../inbound.types.ts";
import { parseButtonData } from "../inbound/button-data.ts";
import type { LedgerLine } from "../ledger/ledger.types.ts";
import { stepOf, walkProgress } from "../watch/walk.ts";
import type { WalkReply } from "../watch/walk.types.ts";
import { reply } from "./answer-reply.ts";
import { carryOut } from "./answer-writes.ts";
import { ACTION_LABELS, buttonsOf,SIDE_ACTIONS } from "./keyboards.ts";
import { orderLiaison } from "./liaison-order.ts";
import { sideAction } from "./side-actions.ts";

/**
 * A press on a request whose brief is a procedure. Done is the walk's; Stuck is the liaison's, once per step; Later and Explain more are as they are everywhere; anything else is not a button of a walk.
 * @param dependencies the presses' shared dependencies
 * @param press the press, its request, the row and the walk
 */
export async function walkPress(dependencies: PressDependencies, press: WalkPress): Promise<Answered> {
  const { accepted, request, ref, lines } = press;
  if (accepted.kind !== "button") return { action: "not-an-answer" };
  const { walks } = dependencies;
  if (walks === undefined) return reply({ accepted, reason: "no-walk", request, text: "I cannot read a step back from here, so I cannot walk you through this. Nothing was written." });
  const button = parseButtonData(accepted.data);
  if (button?.kind === "action" && button.name === "done") return walkDone(dependencies, walks, press);
  if (button?.kind === "action" && button.name === "stuck") return orderLiaison(dependencies, { ...press, step: "stuck", walkStep: stepAt(lines, request, ref), stepCount: press.walk.steps.length });
  if (button?.kind === "action" && SIDE_ACTIONS.has(button.name)) return sideAction(dependencies, press, button.name);
  return reply({ accepted, reason: "not-a-step-button", request, text: `That is not one of the buttons of this walk-through. Nothing was written.` });
}

/**
 * The walk step a press is about: the step the message shows, else the walk's next one.
 * @param lines the ledger's lines
 * @param request the request the walk belongs to
 * @param ref the message the press sat under
 */
function stepAt(lines: LedgerLine[], request: string, ref: string): number {
  const progress = walkProgress(lines, request);
  return stepOf(lines, request, ref) ?? progress.position;
}

/**
 * The walk's Done: the walk reads the step's `Verify:`, and the last verified step makes the three writes.
 * @param dependencies the presses' shared dependencies
 * @param walks the walk reader
 * @param press the press, its request, the row and the walk
 */
async function walkDone(dependencies: PressDependencies, walks: Walks, press: WalkPress): Promise<Answered> {
  const { accepted, request, ref, walk, row, done } = press;
  const finish = () => carryOut(dependencies, { row, request, ref, done, option: { id: "done", label: ACTION_LABELS.done }, text: "" });
  return walkReply(accepted, request, await walks.done({ request, ref, walk, finish }));
}

/**
 * What the walk said, with the keyboard it asks for and the hook that records its message.
 * @param accepted the value `createInbound` minted
 * @param request the request the walk belongs to
 * @param walked what the walk said
 */
function walkReply(accepted: Accepted, request: string, walked: WalkReply): Answered {
  const { reason, text, buttons, recordSent, clearKeyboard } = walked;
  return { ...reply({ accepted, reason, request, text, clearKeyboard }), ...(buttons !== undefined && { actions: buttonsOf(buttons) }), ...(recordSent !== undefined && { recordSent }) };
}
