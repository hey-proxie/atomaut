/** An order that waits: queued because it cannot be typed now, or held because it is an FYI to a lead seat. */
import { FYI_STALE_MS } from "../ticket-mode/seat-prompt/handoff-queue.ts";
import { EXIT } from "./exit-codes.ts";
import { queueDepthNote } from "./queue-depth-refusals.ts";
import type { HoldFyiInput, QueuedWarningInput,QueueOrderInput } from "./queue-order.types.ts";
import { appendOrder } from "./queue-write.ts";
import { DECISION_FLAG, STANCE, stanceNote } from "./stance-declaration.ts";

/**
 * AN ORDER THAT CANNOT BE TYPED NOW: queued for a seat something delivers to, and refused for any other. Returns the exit code, and reports on stderr either way.
 *
 * ONLY A SEAT OF {@link LIVE_SEATS} HAS A QUEUE, because the chat listener's drain is all that delivers from it. For any other seat a queue entry would wait for ever
 * while its author was told it is held, so the order is refused and the author, who is still at the terminal, sends it again ({@link undeliverable}).
 *
 * WHAT IT DOES NOT DO IS RETRY: a standing seat is CLEARED first and a retry that wins the race wipes the work it
 * interrupted (a per-row instance is not cleared, #2483, so for one the retry is only a second copy).
 *
 * A LIVE SEAT'S QUEUE CAN REFUSE AN ORDER TOO (#2167). The name is checked first, because a typo is an author error whatever the seat
 * is; whether anything delivers to the seat second; and {@link deepQueueRefusal} last, because a report joining a stalled inbox is not a message at all.
 *
 * THE ORDER IS WRITTEN WITH ITS DECLARATION (#2222): `stance` says whether the sender declared it a
 * decision, an FYI, or nothing, and the queue entry records the first as `decision: true`. The author is
 * told what was recorded ({@link stanceNote}), including when it was the default.
 *
 * THE ENTRY CARRIES ITS SENDER (#2344): the asker is known only at this call, so the queued `prompt` is
 * {@link attributed} text and the later delivery names who asked. `sender` is `null` when unknown.
 *
 * @param order the order to queue
 * @param order.label the seat the order is for
 * @param order.text the order's text
 * @param order.why why the order is not typed now
 * @param order.agents the roster read from herdr, or null when it could not be read
 * @param order.path the handoff queue's file
 * @param order.stance the sender's declaration, undeclared by default
 * @param order.sender the session that asked, or null
 * @returns the exit code
 */
export function queueOrLose({ label, text, why, agents, path, stance = STANCE.UNDECLARED, sender }: QueueOrderInput): number {
  const queued = appendOrder({ label, text, why, agents, path, stance, sender });
  if ("code" in queued) return queued.code;
  process.stderr.write(queuedWarning({ id: queued.entry.id, label, why }));
  process.stderr.write(stanceNote(stance));
  process.stderr.write(queueDepthNote(label, path));
  return EXIT.QUEUED;
}

function queuedWarning({ id, label, why }: QueuedWarningInput): string {
  return `NOT PROMPTED NOW: ${why}.\n`
    + `QUEUED ${id} -- the chat listener tries "${label}" again every minute, and delivers it once that session is between tasks. DO NOT RETRY: a retry that lands the instant it goes idle is a second `
    + "copy, and for a standing seat whose previous order was NOT recent, which is cleared first, it also wipes whatever it was "
    + "working on (a per-row instance -- a spawned `worker-<n>`, a `reviewer-<n>` -- is never cleared, and a seat whose previous order "
    + "was under 30 minutes ago is kept or compacted, not cleared).\n";
}

/**
 * AN FYI TO A LEAD SEAT NEVER WAKES OR CLEARS IT, idle or not (chairman, 2026-10-04, #3562). For a seat of {@link LIVE_SEATS} it is queued: it waits for the seat's
 * next queued order, rides in it, and is dropped if it is still waiting after {@link FYI_STALE_MS}. For any other seat it is refused, since no order is delivered from the queue for it to ride in.
 * The sender is told exactly that, because "QUEUED" alone is the line an author reads as "it will be delivered soon" and then asks again.
 *
 * @param order the FYI being held
 * @param order.label the seat it is for
 * @param order.text the order's text
 * @param order.agents the roster read from herdr, or null when it could not be read
 * @param order.path the handoff queue's file
 * @param order.stance the sender's declaration
 * @param order.sender the session that asked, or null
 */
export function holdFyi({ label, text, agents, path, stance, sender }: HoldFyiInput): number {
  const why = `an order that declares no decision never wakes or clears "${label}"`;
  const queued = appendOrder({ label, text, why, agents, path, stance, sender, fyi: true });
  if ("code" in queued) return queued.code;
  process.stderr.write(`HELD ${queued.entry.id} -- ${why}. It rides in the next real order queued for "${label}" and `
    + `is DROPPED if none comes within ${Math.round(FYI_STALE_MS / 3_600_000)}h. If this needs an answer, send it again with ${DECISION_FLAG} -- the same words are the same order, `
    + "so it is not queued twice; if it can go on a row, write it there.\n");
  process.stderr.write(stanceNote(stance));
  process.stderr.write(queueDepthNote(label, path));
  return EXIT.QUEUED;
}
