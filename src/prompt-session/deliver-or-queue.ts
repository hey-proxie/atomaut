/** Whether an order is typed now or queued, and the class of each order that went. */
import { dirname } from "node:path";

import type { SessionOption } from "../agents/herdr-agents.types.ts";
import { ORG_SESSION } from "../herdr-agents/org-session.ts";
import { readOrNull } from "../lib/unreadable.ts";
import { isLeadSeat } from "../ticket-mode/seat-prompt/handoff-queue/lead-seats.ts";
import { orderClockIn } from "../ticket-mode/seat-prompt/order-clock.ts";
import { allowanceRefusal, pausedNow, unavailableReason } from "../ticket-mode/seat-prompt/seat-allowance.ts";
import { promptable } from "../ticket-mode/seat-prompt/seat-delivery.ts";
import type { AllowanceRead, LedgerAndClock, PromptOrder, TypingRefusalInput } from "./deliver-or-queue.types.ts";
import { EXIT } from "./exit-codes.ts";
import { LIVE_SEATS } from "./live-seats.ts";
import { recordOrder } from "./order-records.ts";
import { holdFyi, queueOrLose } from "./queue-order.ts";
import { STANCE } from "./stance-declaration.ts";
import { promptDirect, promptLive } from "./typed-order.ts";

/**
 * {@link deliverOrQueue}, and the order's class in the failure ledger (#4452) once it has gone: every order that was queued or delivered, whoever sent it. A refused order
 * (`EXIT.REFUSED`) is recorded nowhere, as it is in no queue. `ledger` and `now` are for a test.
 * @param order the order to deliver, with its ledger and time when a test supplies them
 */
export function promptOrQueue(order: PromptOrder & LedgerAndClock): number {
  const { ledger = {}, now = Date.now(), ...delivery } = order;
  const code = deliverOrQueue(delivery);
  if (code !== EXIT.REFUSED) recordOrder(order.path, { label: order.label, text: order.text, sender: order.sender, now, io: ledger });
  return code;
}

/**
 * Delivers the order when its seat is between tasks. Otherwise queues it for a seat of {@link LIVE_SEATS}, and refuses it for any other. An FYI to a lead seat is held or refused before that check, because waking an idle lead seat is the cost an FYI declaration exists to refuse.
 * There is no depth gate on this path, because a seat between tasks takes the order now and joins no pile.
 * A reviewer's tree is re-pointed here, because the reviewer's sandbox cannot move its own tree, and only on this idle path: a reviewer mid-turn keeps its files.
 * A prompt refused after the seat was judged idle takes the same path as one to a busy seat, because the seat went to work in between; a refused clear does not, because the text already went and sending it again would deliver it twice.
 * @param order the order to deliver
 * @param order.run how herdr is called
 * @param order.label the seat the text goes to
 * @param order.text what is submitted to the seat
 * @param order.agents the roster read from herdr, or why it could not be read
 * @param order.path the handoff queue's file
 * @param order.stance the sender's declaration: a decision, an FYI, or none
 * @param order.sender the session that asked, or null
 * @param order.sleep the clear's settle, passed on to the clear
 * @param order.checkout the seams {@link repointedForReviewer} takes
 * @param order.contextRoot the transcript root the compact check reads
 * @param order.clock the seat's last-order record and the time
 * @param order.live true to type the order into a working seat of {@link LIVE_SEATS}
 * @param order.session the herdr session the seat lives in
 * @param order.allowance why the seat is out of usage allowance, or null
 * @returns the exit code
 */
function deliverOrQueue({ run, label, text, agents, path, stance, sender, sleep, checkout, contextRoot, clock = orderClockIn(`${dirname(path)}/last-order`), live = false, session = ORG_SESSION,
  allowance = allowanceRead(run, dirname(path), { session }) }: PromptOrder): number {
  const leadFyi = (stance === STANCE.FYI || stance === STANCE.UNDECLARED) && isLeadSeat(label);
  if (leadFyi) return holdFyi({ label, text, agents, path, stance, sender });
  const typedLive = live && isTakingChatWhileBusy(label, agents);
  const why = typingRefusal({ label, agents, typedLive, allowance });
  if (why) return queueOrLose({ label, text, why, agents, path, stance, sender });
  if (typedLive) return promptLive({ run, label, text, agents, path, stance, sender, clock, session });
  return promptDirect({ run, label, text, agents, path, stance, sender, sleep, checkout, contextRoot, clock, session });
}

/**
 * Why the order to `label` is not to be typed now, or `null`: the seat may not be prompted ({@link promptable} on `agents`, which a `typedLive` order to a
 * working live seat passes), or it is out of usage allowance. `allowance` is asked only of an order that would be typed, so a seat that may not be prompted
 * is queued without the herdr and transcript read (HEY-79).
 */
function typingRefusal({ label, agents, typedLive, allowance }: TypingRefusalInput): string | null {
  return (typedLive ? null : promptable(label, readOrNull(agents))) ?? allowance(label);
}

/**
 * The production allowance read: the account's pause as recorded in `stateDirectory`, which the tick owns and writes, else the seat's own word, asked through
 * `run`, in herdr's `session` (`org` by default). Nothing is read until a seat is asked about.
 */
export function allowanceRead(run: PromptOrder["run"], stateDirectory: string, { session }: SessionOption = {}): AllowanceRead {
  return (label) => allowanceRefusal(pausedNow(Date.now(), { dir: stateDirectory }), (seat) => unavailableReason(seat, { run, session }))(label);
}

/** Whether `label` is a seat of {@link LIVE_SEATS} that `agents` reports working: a `blocked` or `unknown` one is refused and queued as any seat is. */
const isTakingChatWhileBusy = (label: string, agents: PromptOrder["agents"]): boolean =>
  LIVE_SEATS.includes(label) && readOrNull(agents)?.find((agent) => agent.label === label)?.status === "working";
