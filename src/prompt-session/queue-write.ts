/** The write of one order to the handoff queue, and the refusals that come before it. */
import { thrownFields } from "../lib/thrown.ts";
import { isUnreadable } from "../lib/unreadable.ts";
import { queueHandoff } from "../ticket-mode/seat-prompt/handoff-queue.ts";
import { EXIT } from "./exit-codes.ts";
import { LIVE_SEATS } from "./live-seats.ts";
import { deepQueueRefusal, NOT_QUEUED_PREFIX, queueDepth } from "./queue-depth-refusals.ts";
import type { AppendOrderInput, QueueRefusalInput, QueueWrite, RosterListing, UndeliverableInput, WriteQueuedInput } from "./queue-write.types.ts";
import { attributed } from "./sender-identity.ts";
import { DECISION_FLAG, STANCE } from "./stance-declaration.ts";

/**
 * THE SHARED HALF OF QUEUEING: refuse a name the org does not know, a seat nothing delivers to and a pile that is too deep, then write the entry. Returns the entry, or the exit code
 * of a refusal that has already been printed -- so the two callers differ only in what they SAY about a queued order.
 * The depth is refused before the write, because a refusal after it would leave the order on the queue it was refused for joining.
 *
 * @param order `fyi` marks an entry {@link holdFyi} wrote, for the delivery to hold
 * @param order.label the string
 * @param order.text the string
 * @param order.why the string
 * @param order.agents the list of object with `label`, `status` or literal
 * @param order.path the string
 * @param order.stance the Stance
 * @param order.sender the string or literal
 * @param order.fyi `fyi` marks an entry {@link holdFyi} wrote, for the delivery to hold
 */
export function appendOrder({ label, text, why, agents, path, stance, sender, fyi = false }: AppendOrderInput): QueueWrite {
  const isDecision = stance === STANCE.DECISION;
  const refusal = queueRefusalOf({ label, text, why, agents, path, decision: isDecision, fyi });
  if (refusal !== null) {
    process.stderr.write(refusal);
    return { code: EXIT.REFUSED };
  }
  return writeQueued({ label, text, why, path, sender, decision: isDecision, fyi });
}

function queueRefusalOf({ label, text, why, agents, path, decision, fyi }: QueueRefusalInput): string | null {
  if (!queueable(label, agents)) return `${NOT_QUEUED_PREFIX}${why}. Nothing will retry this -- a name the org `
      + "does not know is an author error, not a busy session. Fix the name and run it again.\n";
  if (!LIVE_SEATS.includes(label)) return undeliverable({ label, text, why, fyi });
  return deepQueueRefusal(queueDepth(label, path).mine, { label, text, decision });
}

/**
 * The refusal of an order to a seat nothing delivers a queued order to, with the order's text, which may have come on stdin and exist nowhere else.
 * @param order the refused order
 * @param order.label the seat the order is for
 * @param order.text the order's text
 * @param order.why why it is not typed now
 * @param order.fyi whether it was to be held for the seat's next order: such an order is not typed into an idle seat either, so sending it again unchanged would not help
 */
function undeliverable({ label, text, why, fyi }: UndeliverableInput): string {
  const remedy = fyi
    ? `Nothing on this host would hand it over later. Write it on the row, or send it again with ${DECISION_FLAG} if it needs an answer.`
    : `Nothing on this host would deliver it later: run it again when "${label}" is between tasks.`;
  return `${NOT_QUEUED_PREFIX}${why}. THIS ORDER WAS NOT SENT. ${remedy}\nYOUR ORDER, UNCHANGED:\n${text}\n`;
}

function writeQueued({ label, text, why, path, sender, decision, fyi }: WriteQueuedInput): QueueWrite {
  try {
    return { entry: queueHandoff(path, { session: label, prompt: attributed(text, sender), decision, fyi }) };
  } catch (error) {
    process.stderr.write(`NOT PROMPTED, AND NOT QUEUED: ${why}; and the queue at ${path} could not be `
      + `written (${String(thrownFields(error).message ?? error).split("\n", 1)[0].slice(0, 120)}). `
      + "THIS ORDER IS LOST -- nothing else holds a copy. Send it again.\n");
    return { code: EXIT.REFUSED };
  }
}

/**
 * CAN A LATER ATTEMPT OUTLAST THIS REFUSAL, or is it one only the author can fix?
 *
 * THE WHOLE VALUE OF THE QUEUE IS THAT IT DELIVERS WITHOUT ANYONE WATCHING, which is exactly why a
 * misaddressed order must never reach it: `"reviewr"` is not a session that will be free later, it is a
 * typo, and queueing it would hold an order nobody is waiting for until `HANDOFF_STALE_MS` names it two
 * hours from now. An author who is still at the terminal can fix that in one second.
 *
 * Everything else may queue, INCLUDING a failed roster read. An unreadable `agents` is "could not ask herdr",
 * not "no such session" -- the target may be perfectly fine and the next attempt can ask again, so the
 * order survives. Queueing on a refusal we could not classify errs toward the order existing somewhere,
 * which is this file's whole subject.
 *
 * @param label the seat the order is for
 * @param agents the roster read from herdr, or why it could not be read
 */
export function queueable(label: string, agents: RosterListing): boolean {
  if (isUnreadable(agents)) return true;
  return agents.some((a) => a.label === label);
}
