import { useEffect, useRef, useState } from "react";

import { useModalFocus } from "../lifecycle/use-modal-focus.ts";
import { useShell } from "../shell/ShellProvider.tsx";
import type { SearchPaletteProps } from "./SearchPalette.types.ts";
import { PaletteView } from "./SearchPalette/PaletteView.tsx";
import { useOpeners } from "./SearchPalette/use-openers.ts";
import { useResults } from "./SearchPalette/use-results.ts";

/**
 * The "Search tickets" palette (A11-387): a modal over every page that searches every open ticket in the tracker, whoever holds it and whatever its project, and the runs in the queue.
 * ↑ and ↓ move the active row, Enter opens its ticket on the Tickets page (or views its run when its ticket is not open), Shift+Enter views its run, and Esc closes.
 * The palette's keys are its own: an Esc that closes it closes nothing behind it.
 * @param props the palette's props
 * @param props.page the page the palette is open over
 * @param props.onClose closes the palette
 */
export function SearchPalette({ page, onClose }: SearchPaletteProps) {
  const shell = useShell();
  const { dialog, onKeyDown: trapKey } = useModalFocus(onClose);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);
  const [text, setText] = useState("");
  const [chosen, setChosen] = useState(0);
  const results = useResults(shell, text);
  const openers = useOpeners(shell, page, onClose);
  return <PaletteView state={{ shell, dialog, trapKey, input, text, setText, chosen, setChosen, results, openers, onClose }} />;
}
