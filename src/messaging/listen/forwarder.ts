/**
 * WHAT THE LISTENER DOES WITH AN ACCEPTED VALUE: the answers path first, then `converse` for what is not an answer.
 */

import { attemptAsync } from "../../lib/attempt.ts";
import type { Accepted } from "../inbound.types.ts";
import type { AcceptedConsumer, ClearKeyboard, ForwarderPorts, NotWrittenFailure, NotWrittenPorts } from "../listen.types.ts";
import type { MessagingProvider } from "../providers/provider-contract.types.ts";

const WRITE_FAILED_TEXT = "Could not reach GitHub to record that. Nothing was written; do it again to retry.";

/**
 * What the listener does with an accepted value: it answers a request on its row and tells the chairman what happened, and hands anything else to
 * `converse`. `send` speaks to the chairman's chat, so a reply needs no chat id, and a button press is NOT answered again here: `runListener` stops
 * the spinner of every press before the core sees it, and Telegram takes one answer per query.
 *
 * A message the answers path says can no longer be answered has its keyboard taken off FIRST (a11ign/a11ign#3423), so a second press cannot happen while the
 * reply is on its way; a failure to do it is logged and does not stop the reply, which is what the chairman is owed.
 *
 * A reply that carries `actions` is sent with them, and `recordSent` is told the sent message's ref (a11ign/a11ign#3425: the walk's next step is a message the ledger must know to understand a press under it).
 *
 * `clearKeyboard` is the provider's; a caller with none draws no keyboards.
 * @param ports the answers path, which answers each accepted value, with `send`, `converse`, `log` and `clearKeyboard` the listener's other ports
 */
export function createForwarder(ports: ForwarderPorts): AcceptedConsumer {
  return (accepted) => forwardAccepted(accepted, ports);
}

async function forwardAccepted(accepted: Accepted, ports: ForwarderPorts): Promise<void> {
  const answered = await attemptAsync(() => ports.answers.answer(accepted));
  if (!answered.ok) return tellNotWritten({ updateId: accepted.updateId, error: answered.error }, { send: ports.send, log: ports.log });
  const result = answered.value;
  if (result.action !== "reply") return ports.converse(accepted);
  if (result.clearKeyboard !== null) await takeKeyboardOff(ports, result.clearKeyboard);
  const sent = await ports.send({ text: result.text, ...(result.actions !== undefined && { actions: result.actions }) });
  result.recordSent?.(String(sent?.messageRef));
}

/**
 * Takes the keyboard off a message the reply is sent under. A failure is logged and the reply goes on: the chairman is owed the reply, not the keyboard.
 * @param ports the forwarder's ports, with `clearKeyboard` and `log`
 * @param messageRef the message whose keyboard is taken off
 */
async function takeKeyboardOff(ports: ForwarderPorts, messageRef: Parameters<ClearKeyboard>[0]): Promise<void> {
  if (ports.clearKeyboard === undefined) return;
  const cleared = await attemptAsync(() => ports.clearKeyboard?.(messageRef));
  if (!cleared.ok) ports.log(`messaging:listen: could not take the keyboard off message ${messageRef}: ${Error.isError(cleared.error) ? cleared.error.message : String(cleared.error)}`);
}

/** `failure` is the update that could not be answered. It is in the ledger already, so it will not come again; the chairman is told through `ports`, and the next press resumes from the last step recorded. */
async function tellNotWritten(failure: NotWrittenFailure, ports: NotWrittenPorts): Promise<void> {
  ports.log(`messaging:listen: update ${failure.updateId} could not be answered: ${Error.isError(failure.error) ? failure.error.message : String(failure.error)}`);
  await ports.send({ text: WRITE_FAILED_TEXT });
}

/**
 * The forwarder's `clearKeyboard` for a provider: the provider's own (messaging contract 1.1), and nothing to do for one without it, which draws no keyboards.
 * @param provider the provider whose `clearKeyboard` is called
 */
export function clearKeyboardOf(provider: Pick<MessagingProvider, "clearKeyboard">): ClearKeyboard {
  return async (messageRef) => { await provider.clearKeyboard?.(messageRef); };
}
