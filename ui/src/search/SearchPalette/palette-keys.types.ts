import type { ChooseRow } from "../SearchPalette.types.ts";

/** The move of the active row by an arrow key: the active row, the number of rows, and how the active row is set. */
export type ChoiceMove = { active: number; count: number; setChosen: ChooseRow };
