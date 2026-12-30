/**
 * One attempt to send: the rate limiter is asked, then the provider, and the ledger is written whatever came of it.
 */

import type { Attempted, Effects, OutgoingSend, SendResult } from "../core.types.ts";
import { describeError,STATUS } from "../ledger/ledger.ts";

/**
 * Asks the rate limiter, then the provider.
 * @param context the messenger's effects
 * @param message the message to send
 * @param attempt the ledger key the attempt is for, and the fields the ledger line carries besides the outcome
 */
export async function attemptSend(context: Effects, message: OutgoingSend, attempt: Attempted): Promise<SendResult> {
  const gate = context.limiter.tryAcquire();
  if (!gate.ok) return recordHeldBack(context, gate.reason, attempt);
  return sendOrRecordFailure(context, message, attempt);
}

function recordHeldBack({ record }: Effects, reason: "rate" | "hourly-cap", { key, extra }: Attempted): SendResult {
  const status = reason === "hourly-cap" ? STATUS.digested : STATUS.deferred;
  return { status, line: record({ key, status, reason, ...extra }) };
}

async function sendOrRecordFailure(context: Effects, message: OutgoingSend, { key, extra }: Attempted): Promise<SendResult> {
  try {
    return await sendAndRecord(context, message, { key, extra });
  } catch (error) {
    return { status: STATUS.failed, line: context.record({ key, status: STATUS.failed, error: describeError(error), ...extra }) };
  }
}

/**
 * Sends `message` by `provider`, tells the `limiter`, and has `record` write the line for `key`, with `extra`. `silent` is what the provider says it APPLIED, not what was asked: a bot
 * cannot read `disable_notification` back, so this line is the only evidence "was it silent" will ever have. A provider that returns none
 * is `null` (unknown), never `false` (loud).
 */
async function sendAndRecord({ provider, limiter, record }: Effects, message: OutgoingSend, { key, extra }: Attempted): Promise<SendResult> {
  const result = await provider.send(message);
  if (typeof result?.messageRef !== "string" || result.messageRef === "") throw new Error("provider returned no messageRef");
  limiter.noteDelivered();
  const silent = typeof result.silent === "boolean" ? result.silent : null;
  const cut = result.interrupted === true ? { interrupted: true } : {};
  return { status: STATUS.sent, line: record({ key, status: STATUS.sent, providerMessageId: result.messageRef, silent, ...cut, ...extra }) };
}
