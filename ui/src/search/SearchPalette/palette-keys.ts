import type { KeyboardEvent } from "react";

import type { Match } from "../search-model.types.ts";
import type { Openers, PaletteState, TrapKey } from "../SearchPalette.types.ts";
import type { ChoiceMove } from "./palette-keys.types.ts";

/**
 * The keys typed in the search box: ↑ and ↓ move the active row, and Enter opens it or views its run.
 * @param state everything the palette's parts read
 * @param active the index of the active row
 */
export function keyHandlerOf(state: PaletteState, active: number) {
  const { rows } = state.results;
  return (event: KeyboardEvent<HTMLInputElement>) => {
    const match = rows[active];
    if (event.key === "ArrowDown" || event.key === "ArrowUp") moveChoice(event, { active, count: rows.length, setChosen: state.setChosen });
    else if (match !== undefined && event.key === "Enter") enterOn(event, match, state.openers);
  };
}

/**
 * Moves the active row by one with an arrow key, within the rows there are.
 * @param event the key press
 * @param move the active row, the number of rows, and how the active row is set
 */
function moveChoice(event: KeyboardEvent<HTMLInputElement>, move: ChoiceMove): void {
  event.preventDefault();
  move.setChosen(event.key === "ArrowDown" ? Math.min(move.active + 1, move.count - 1) : Math.max(move.active - 1, 0));
}

/**
 * Enter on a row: opens its ticket, or views its run when it has no ticket open, or with Shift.
 * @param event the key press
 * @param match the active row
 * @param openers what opening a row does
 */
function enterOn(event: KeyboardEvent<HTMLInputElement>, match: Match, openers: Openers): void {
  event.preventDefault();
  if (event.shiftKey || match.ticket === null) openers.viewRun(match);
  else openers.openTicket(match);
}

/**
 * The palette's dialog keys: an Esc that closes it closes nothing behind it.
 * @param trapKey the focus trap's key handler
 */
export function containerKeyDown(trapKey: TrapKey) {
  return (event: KeyboardEvent<HTMLDivElement>) => {
    event.stopPropagation();
    trapKey(event);
  };
}
