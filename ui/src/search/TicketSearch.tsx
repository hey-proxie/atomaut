import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";

import { useShell } from "../shell/ShellProvider.tsx";
import { SearchIcon } from "./SearchIcon.tsx";
import { SearchPalette } from "./SearchPalette.tsx";
import type { PaletteAction } from "./SearchPalette.types.ts";
import type { SearchControls, TicketSearchProps } from "./TicketSearch.types.ts";

/** Whether the browser runs on an Apple system, whose shortcut is ⌘K rather than Ctrl+K. */
const isApple = (): boolean => /Mac|iPhone|iPad/.test(globalThis.navigator?.platform ?? "");

/** Whether a dialog is open already (New ticket, Run options, the notification panel): the shortcut opens nothing over it, so one Esc never closes two. */
const isDialogOpen = (): boolean => document.querySelector("[role=dialog]") !== null;

/**
 * Whether a key is held that commands rather than types: ⌘, or Ctrl off an Apple system, where Ctrl+K in a text field deletes to the end of the line.
 * @param event the keydown event
 */
const isCommanding = (event: KeyboardEvent): boolean => event.metaKey || (event.ctrlKey && !isApple());
/**
 * Whether a key is held that makes K another shortcut.
 * @param event the keydown event
 */
const hasOtherModifier = (event: KeyboardEvent): boolean => event.altKey || event.shiftKey;
/**
 * Whether the key is the palette's shortcut: Ctrl+K, or ⌘K.
 * @param event the keydown event
 */
const isShortcut = (event: KeyboardEvent): boolean => event.key.toLowerCase() === "k" && isCommanding(event) && !hasOtherModifier(event);

/**
 * The sidebar's "Search tickets" button, with its ⌘K / Ctrl+K hint, and the palette it opens over the page. Only an instance whose tracker can search (`config.search`) has either:
 * on any other, neither the button nor the shortcut exists.
 * @param props the search's props
 * @param props.page the page shown
 */
export function TicketSearch({ page }: TicketSearchProps) {
  const isSearchable = useShell().config?.search === true;
  const [open, setOpen] = useState(false);
  const show = useCallback(() => setOpen(true), []);
  useShortcut(isSearchable ? show : null);
  if (!isSearchable) return null;
  return searchControls({ page, open, show, close: () => setOpen(false) });
}

function searchControls({ page, open, show, close }: SearchControls) {
  return (
    <>
      <button type="button" className="search-button" aria-haspopup="dialog" aria-label="Search tickets" aria-keyshortcuts="Control+K Meta+K" onClick={show}>
        <SearchIcon size={14} />
        <span className="search-button-label">Search tickets</span>
        <kbd className="search-button-key">{isApple() ? "⌘K" : "Ctrl+K"}</kbd>
      </button>
      {open ? createPortal(<SearchPalette page={page} onClose={close} />, document.body) : null}
    </>
  );
}

/**
 * Ctrl+K, or ⌘K, anywhere on the page calls `open`; nothing does while `open` is null.
 * @param open the call the shortcut makes, or null for none
 */
function useShortcut(open: PaletteAction | null): void {
  useEffect(() => {
    if (open === null) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (!isShortcut(event) || isDialogOpen()) return;
      event.preventDefault();
      open();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);
}
