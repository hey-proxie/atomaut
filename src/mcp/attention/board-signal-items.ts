// @ts-check
/** `needs_attention`'s items from the board's signals (A11-533): each signal a source on the board's side wrote (`board-signals/store.ts`) is one item, in its own words. PURE. */
import { candidatesOf } from "../../ticket-mode/board-filing/detectors.ts";
import type { BoardSignal } from "../../ticket-mode/board-signals/store.types.ts";
import type { AttentionItem } from "../needs-attention.types.ts";

/** One item for each of `signals`, as the board's source wrote it, and for one the board would file, how to dismiss it (HEY-327); none when the signals are unread (null). PURE. */
export const boardSignalItems = (signals: readonly BoardSignal[] | null): AttentionItem[] =>
  (signals === null ? [] : signals).map((signal) => {
    const { kind, key, reason, since, target, lane } = signal;
    return { kind, key, reason, since, act: actOf(signal), ...(target !== undefined && { target }), ...(lane !== undefined && { lane }) };
  });

/** What acts on `signal`: its source's words, and the dismissal of the detector item it is, by the whole id, when it is one. PURE. */
function actOf(signal: BoardSignal): string {
  const [item] = candidatesOf([signal]);
  return item === undefined ? signal.act : `${signal.act}; filing_dismiss(id: "${item.id}", reason: "…", confirm: true) drops it`;
}

/** The signals that are the cause of a hold on every queued run: the host's expired Claude login (HEY-120), the memory pressure a run is frozen for (HEY-143), and the run whose command holds the disk or CPU while starts wait (HEY-159). */
const HOLD_SIGNALS: ReadonlySet<string> = new Set(["claude-login", "run-frozen", "pressure-cause"]);

/**
 * The `items` without the board's own "holds every queued run on purpose" item while the `signals` carry the cause of that hold ({@link HOLD_SIGNALS}): it is one item, the one that says what to do about the cause.
 * Every other item stays. PURE.
 */
export function withoutSignalledHold(items: AttentionItem[], signals: readonly BoardSignal[] | null): AttentionItem[] {
  if (signals?.some(({ kind }) => HOLD_SIGNALS.has(kind)) !== true) return items;
  return items.filter(({ kind, reason }) => kind !== "not-starting" || !reason.startsWith(HOLD_REASON));
}

const HOLD_REASON = "the board holds every queued run on purpose";
