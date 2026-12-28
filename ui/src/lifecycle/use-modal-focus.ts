import { type KeyboardEvent, useEffect, useRef } from "react";

import type { DialogClose, DialogRef, FocusMemory, FocusRestore } from "./use-modal-focus.types.ts";

/**
 * The last element outside a dialog that had the focus. A button that opens a dialog by asking the instance first is disabled while it waits, which drops the focus to the page, so the dialog that
 * opens a moment later finds the page and not the button as its opener.
 */
const focusMemory: FocusMemory = { lastOutside: null };
if (typeof document !== "undefined") {
  document.addEventListener("focusin", ({ target }) => {
    if (target instanceof HTMLElement && target.closest("[role=dialog]") === null) focusMemory.lastOutside = target;
  });
}

/** What Tab can reach: a control taken out of the Tab order (`tabindex="-1"`) is never the first or last stop the trap wraps between. */
const FOCUSABLE = ["button:not(:disabled)", "input:not(:disabled)", "a[href]", "select:not(:disabled)", "textarea:not(:disabled)", "[tabindex]"].map((selector) => `${selector}:not([tabindex='-1'])`).join(", ");

/**
 * Takes the focus into the dialog while it is open, keeps Tab inside it, closes on Escape, and gives the focus back to the control that opened it.
 * @param close what closes the dialog
 */
export function useModalFocus<Dialog extends HTMLElement = HTMLDivElement>(close: DialogClose) {
  const dialog = useRef<Dialog>(null);
  useEffect(() => focusDialog(dialog), []);
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") return close();
    if (event.key !== "Tab" || dialog.current === null) return;
    wrapFocus(event, dialog.current);
  };
  return { dialog, onKeyDown };
}

function focusDialog(dialog: DialogRef): FocusRestore {
  const active = document.activeElement;
  const opener = active instanceof HTMLElement && active !== document.body ? active : focusMemory.lastOutside;
  dialog.current?.focus();
  return () => {
    if (opener instanceof HTMLElement) opener.focus();
  };
}

function wrapFocus(event: KeyboardEvent, dialog: HTMLElement): void {
  const inside = [...dialog.querySelectorAll<HTMLElement>(FOCUSABLE)];
  const [first, last] = [inside[0], inside.at(-1)];
  if (first === undefined || last === undefined) return;
  const edge = event.shiftKey ? first : last;
  if (!(document.activeElement === edge || document.activeElement === dialog)) {
    return;
  }

  event.preventDefault();
  (event.shiftKey ? last : first).focus();
}
