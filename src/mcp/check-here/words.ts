// @ts-check
/** The words `check_here` and `check_in` share for a call of `check_here` (HEY-580). PURE. */
import type { HereView } from "./check-here.types.ts";

/** The call that reads the check `id`, ready to copy. */
export const readCall = (id: string): string => `check_here {"id": "${id}"}`;

/** Where a call with no result stands, by its `state`, what it `waits` for and the `minutes` it has. */
export const stateWords = ({ state, waits, minutes }: HereView): string =>
  state === "queued" ? `queued, waiting for ${waits}` : `running, with ${minutes} minutes from its start`;
