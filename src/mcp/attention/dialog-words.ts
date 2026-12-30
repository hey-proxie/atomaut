/** How an item says where a run's dialog is, and how it is answered. */
import type { ViewEntry } from "../../ticket-mode/board-view/view-types-and-filters.ts";

/**
 * Where a run that is not finished shows its dialog: `; pane <pane> in workspace <workspace>` when the board names both (A11-479), else nothing. PURE.
 * @param entry the card of the run, from the board's queue
 */
export const paneWords = (entry: ViewEntry): string =>
  (entry.phase === "finished" || entry.pane === undefined || entry.workspace === undefined ? "" : `; pane ${entry.pane} in workspace ${entry.workspace}`);

/** How the dialog of `entry`, a run not finished, is answered: with `pane_input` or in the run's terminal while it holds a workspace (HEY-5), else in the terminal. PURE. */
export const answersWith = (entry: ViewEntry): string =>
  (entry.workspace === undefined ? " in the run's terminal" : ` with pane_input(key: "${entry.ticket.key}", choice: "<its words>", confirm: true) or in the run's terminal`);

/** Where the dialog of `entry`, a run not finished, can be read: `pane(key: …) shows it; ` while the run holds a workspace (A11-479), else nothing. PURE. */
export const paneShows = (entry: ViewEntry): string => (entry.workspace === undefined ? "" : `pane(key: "${entry.ticket.key}") shows it; `);
