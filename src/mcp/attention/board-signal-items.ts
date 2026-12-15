// @ts-check
/** `needs_attention`'s items from the board's signals (A11-533): each signal a source on the board's side wrote (`board-signals/store.ts`) is one item, in its own words. PURE. */
import type { BoardSignal } from "../../ticket-mode/board-signals/store.ts";
import type { AttentionItem } from "../needs-attention.ts";

/** One item for each of `signals`, as the board's source wrote it; none when the signals are unread (null). PURE. */
export const boardSignalItems = (signals: readonly BoardSignal[] | null): AttentionItem[] =>
  (signals ?? []).map(({ kind, key, reason, since, act, target }) => ({ kind, key, reason, since, act, ...(target === undefined ? {} : { target }) }));

/**
 * The `items` without the board's own "holds every queued run on purpose" item while the `signals` carry the `claude-login` one (HEY-120): the host's expired Claude login is the cause of that hold, and it is one item, the one
 * that says what to run. Every other item stays. PURE.
 */
export function withoutLoginHold(items: AttentionItem[], signals: readonly BoardSignal[] | null): AttentionItem[] {
  if (signals?.some(({ kind }) => kind === "claude-login") !== true) return items;
  return items.filter(({ kind, reason }) => kind !== "not-starting" || !reason.startsWith(HOLD_REASON));
}

const HOLD_REASON = "the board holds every queued run on purpose";
