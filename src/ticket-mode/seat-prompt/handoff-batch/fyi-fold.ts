// @ts-check
/**
 * Which queued FYIs go with a real order, which stay held and which have expired. It imports no row-mode module (see `handoff-batch.ts`).
 *
 * @module
 */
import { declaresDecision, FYI_STALE_MS } from "../handoff-queue.ts";
import { isLeadSeat } from "../handoff-queue/lead-seats.ts";
import type { FoldedFyis, FoldedHandoff, FoldFyisOptions, FyiFacts, LeadTest } from "./fyi-fold.types.ts";

/**
 * Splits the queue into what this tick may deliver, what stays held, and what has expired.
 *
 * An FYI is luggage on a real order: delivered alone, it would wake its seat to say nothing was asked, so the seats with a real order this tick take their FYIs in the same batch. The gate's own orders carry theirs through `ridingGateOrders`, and every other FYI is held; one past `FYI_STALE_MS` is expired, dropped by the caller with a line and never delivered late.
 *
 * @param handoffs the queued orders for every target
 * @param options the clock and the lead-seat test
 * @param options.now the time, which ages each FYI
 * @param options.isLead tells whether a label is a lead seat
 */
export function foldFyis<T extends FoldedHandoff>(handoffs: readonly T[], { now = Date.now(), isLead = isLeadSeat }: FoldFyisOptions = {}): FoldedFyis<T> {
  const fyis = handoffs.filter((h) => holdsAsFyi(h, isLead));
  const real = handoffs.filter((h) => !fyis.includes(h));
  const expired = fyis.filter((h) => now - Number(h.queuedAt ?? 0) >= FYI_STALE_MS);
  const live = fyis.filter((h) => !expired.includes(h));
  const waking = new Set(real.map((h) => h.session));
  return { deliver: [...real, ...live.filter((h) => waking.has(h.session))], held: live.filter((h) => !waking.has(h.session)), expired };
}

/**
 * Whether a queued order is an FYI that must not wake its seat: `prompt:session` held it at write time (`fyi`), it declares no decision, it is addressed to a lead seat, and it is not a re-send of an order a restart killed (`resume`).
 *
 * An undeclared order reads as an FYI, so the flag is read here and never re-derived from a missing decision: an order the chairman queued as a real one, or one written before the field existed, is never held.
 *
 * @param handoff the queued order
 * @param handoff.session the label of the seat it is for
 * @param handoff.decision whether its sender declared it an ask for an answer
 * @param handoff.fyi whether `prompt:session` held it as an FYI
 * @param handoff.resume whether it re-sends an order a restart killed
 * @param isLead tells whether a label is a lead seat
 */
export function holdsAsFyi(handoff: FyiFacts, isLead: LeadTest = isLeadSeat) {
  return handoff.fyi === true && !declaresDecision(handoff) && handoff.resume !== true && isLead(handoff.session);
}
