/**
 * THE IDENTITY CHECK FOR AN `InboundEvent`, from a provider with no user and chat id.
 */

import type { Acceptance, Accepted, AcceptedEventSite, EventCheck, EventContent, Facts } from "../inbound.types.ts";
import { DROP_REASON } from "./drop-reason.ts";
import { describeContent, isObject, safeId } from "./wire-values.ts";

/**
 * The identity check for an `InboundEvent`, the counterpart of `acceptUpdate`, for a provider with no user and chat id: the `event`'s `from` must be the
 * `declared` one. What it mints is for `chairman`, so `isAccepted` and everything after it are unchanged, and also carries `from`: no user or chat was
 * checked. The line's `from` is the DECLARED identity, never the event's, since what a drop claimed to be is a stranger's text. A button press gets no
 * `messageId`, so it can point at no message the organisation sent.
 */
export function acceptEvent(event: unknown, { declared, chairman }: EventCheck): Acceptance {
  const content = eventContent(event);
  const updateId = isObject(event) ? safeId(event.id) : null;
  const facts: Facts = { updateId, userId: null, chatId: null, chatType: null, kind: content?.kind ?? null, event: { from: declared }, ...describeContent(content?.words) };
  if (updateId === null || content === null) return { ok: false, reason: DROP_REASON.malformed, facts };
  if (declared === null) return { ok: false, reason: DROP_REASON.noIdentity, facts };
  if ((event as Record<string, unknown>).from !== declared) return { ok: false, reason: DROP_REASON.wrongIdentity, facts };
  return { ok: true, facts, accepted: acceptedEventOf(content, { updateId, chairman, declared }) };
}

/**
 * What an event says, as the chairman's own words.
 * @param content the event's kind and words
 * @param content.kind whether a message or a button press
 * @param content.words a message's text, or a button's data
 * @param site what the event was checked against
 * @param site.updateId the event's id
 * @param site.chairman the ids the chairman is configured with
 * @param site.declared the identity the provider declares, which the event's sender is
 */
function acceptedEventOf({ kind, words }: EventContent, { updateId, chairman, declared }: AcceptedEventSite): Accepted {
  const base = { updateId, userId: chairman.userId, chatId: chairman.chatId, replyToMessageId: null, from: declared };
  if (kind === "button") return Object.freeze({ ...base, kind, messageId: null, data: words, callbackQueryId: null });
  return Object.freeze({ ...base, kind, messageId: updateId, text: words });
}

/** The kind of `event` and its words (a message's text, a button's data), or null when it is not a well-formed event. */
function eventContent(event: unknown): EventContent | null {
  if (!isObject(event) || typeof event.from !== "string") return null;
  if (event.kind !== "message" && event.kind !== "button") return null;
  const words = event.kind === "message" ? event.text : event.data;
  return typeof words === "string" && words !== "" ? { kind: event.kind, words } : null;
}
