import { type RefObject, useEffect } from "react";

import type { CloseShown, EscapeListener, OutsidePressListener } from "./use-dismiss.types.ts";

/**
 * Closes what the caller shows (it calls this only while it is shown) when the person presses Escape or clicks outside `container`, as the boards' popover and menus do. Escape also
 * gives the focus back to `opener`, the control that opened it; a click elsewhere leaves the focus where the click put it.
 * @param close the function that hides what the caller shows
 * @param container the element whose own clicks do not count as outside
 * @param opener the control that opened the shown element, focused again on Escape
 */
export function useDismiss(close: CloseShown, container: RefObject<HTMLElement | null>, opener: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const outside = closeOnOutsidePress(close, container);
    const escape = closeOnEscape(close, opener);
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [close, container, opener]);
}

function closeOnOutsidePress(close: CloseShown, container: RefObject<HTMLElement | null>): OutsidePressListener {
  return (event) => {
    if (!container.current?.contains(event.target as Node)) close();
  };
}

function closeOnEscape(close: CloseShown, opener: RefObject<HTMLElement | null>): EscapeListener {
  return (event) => {
    if (event.key !== "Escape") return;
    close();
    opener.current?.focus();
  };
}
