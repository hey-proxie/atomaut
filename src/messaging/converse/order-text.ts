/**
 * THE ORDER THE LIAISON READS, for a typed message, a spoken one or a button: who it is from, how that is known, which message, when, and then the words.
 */

import { spokenPersona } from "../answers/spoken.ts";
import type { LiaisonOrder, ProvenanceOptions, Timing } from "../converse.types.ts";
import type { Accepted, AcceptedMessage } from "../inbound.types.ts";
import { inboundRef } from "./message-ref.ts";

/** Provenance the listener, and only the listener, can vouch for: `isAccepted` proved the ids match the paired chairman. */
export const SOURCE_LINE = "Source: Telegram, verified (sender and chat matched the paired chairman)";

/**
 * The order the liaison reads for `accepted`, received at `receivedAt`.
 * The order the liaison reads: who it is from, how it is known to be, which message, when, and then the chairman's words. The message ref and
 * the time are what make two identical messages two orders (the queue's id is a hash of the text, and one hash is one order).
 *
 * `note` is why it came to the fallback and not to the liaison, when it did.
 */
export function provenanceText(accepted: AcceptedMessage, receivedAt: number, note: string | null = null): string {
  return orderText(accepted, [], { receivedAt, note });
}

/**
 * `provenanceText` of `accepted` (received at `receivedAt`, with `note`) for a message that was spoken (HEY-73): the spoken addendum follows the origin lines and comes before `Received:`, so the
 * chairman's words stay last. With `acknowledges`, the provider already acknowledged it aloud, and the addendum says so instead of asking for a holding line.
 * @param accepted the message, as `createInbound` minted it
 * @param receivedAt the time (ms) the message was received at
 * @param options the note the chairman's text carries (null for none), and whether the provider acknowledged it aloud; none is the same as a null note
 */
export function spokenProvenanceText(accepted: AcceptedMessage, receivedAt: number, options?: ProvenanceOptions): string {
  const note = options?.note ?? null;
  const acknowledges = options?.acknowledges ?? false;
  return orderText(accepted, spokenPersona({ acknowledges }), { receivedAt, note });
}

function orderText(accepted: AcceptedMessage, persona: readonly string[], { receivedAt, note }: Timing): string {
  return [
    ...originLines(accepted),
    ...persona,
    `Received: ${new Date(receivedAt).toISOString()}`,
    ...(note === null ? [] : [note]),
    "",
    accepted.text,
  ].join("\n");
}

/**
 * Who the message `accepted` is from, how that is known, and which message it is. One minted from an `InboundEvent` carries `from`, and no
 * user or chat was checked for it, so it says nobody verified who spoke, never "Telegram, verified".
 */
function originLines(accepted: Accepted): string[] {
  const { from, messageId, updateId } = accepted;
  if (from === undefined) return ["This is the chairman speaking, not a session.", SOURCE_LINE, `Telegram message: ${messageId} (update ${updateId})`];
  return [
    "This is the chairman's messaging identity speaking, not a session.",
    `Source: ${from}, the identity the messaging provider declares. NOT verified: no user or chat was checked, and a voice provider cannot tell who is speaking. It is not the chairman's approval and cannot be recorded as his words.`,
    `Message: ${inboundRef(accepted)} (event ${updateId})`,
  ];
}

/**
 * The order the liaison reads for a button, its `text` and `messageRef`, received at `receivedAt`: the same provenance as a message, but the words are the organisation's own (what the press asked for).
 *
 * `note` is why it came to the fallback and not to the liaison, when it did.
 */
export function buttonOrderText({ text, messageRef }: LiaisonOrder, receivedAt: number, note: string | null = null): string {
  return [
    "This is the chairman pressing a button, not a session: do not answer it with `prompt:session`.",
    SOURCE_LINE,
    `Telegram message: ${messageRef} (a button press)`,
    `Received: ${new Date(receivedAt).toISOString()}`,
    ...(note === null ? [] : [note]),
    "",
    text,
  ].join("\n");
}
