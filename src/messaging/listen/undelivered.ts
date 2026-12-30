/**
 * A message `converse` could not take is told to the chairman and ledgered `refused`, never dropped.
 */

import { heardFrom, inboundRef } from "../converse/message-ref.ts";
import type { Accepted } from "../inbound.types.ts";
import { describeError } from "../ledger/ledger.ts";
import type { AcceptedConsumer, TellPorts } from "../listen.types.ts";
import { sendNotice } from "./notice-retries.ts";

/**
 * A message `converse` could not take, because it threw before it wrote a ledger line of its own (the queue would not load, which is what a missing
 * `$ATOMAUT_HOST` looks like, or would not run), is TOLD to the chairman as not delivered and ledgered `refused`, then thrown. One `converse` did account
 * for keeps its own line, and its throw stands: a second line would say the same message was refused after it was queued.
 * @param ports the ledger the refusals are written to, with `send` and `converse` the listener's ports for the notice and the queue
 */
export function tellingWhenUndelivered(ports: TellPorts): AcceptedConsumer {
  return (accepted) => deliverOrRefuse(accepted, ports);
}

async function deliverOrRefuse(accepted: Accepted, ports: TellPorts): Promise<void> {
  try {
    await ports.converse(accepted);
  } catch (error) {
    if (ports.ledger.read().some((line) => line.origin === "converse" && line.updateId === accepted.updateId)) throw error;
    await refuse(accepted, error, ports);
  }
}

async function refuse(accepted: Accepted, cause: unknown, ports: TellPorts): Promise<never> {
  const ack = await sendNotice(ports.send, inboundRef(accepted));
  ports.ledger.append({
    direction: "in", origin: "converse", updateId: accepted.updateId, messageRef: inboundRef(accepted), ...heardFrom(accepted), verdict: "refused", handoff: null,
    ackRef: ack.ref, error: describeError(cause),
  });
  if (ack.error !== null) throw new Error("the queue could not be reached and the chairman could not be told", { cause: ack.error });
  throw new Error(`the queue could not be reached (message update ${accepted.updateId})`, { cause });
}
