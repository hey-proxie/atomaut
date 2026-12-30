import { SEARCH_MIN_CHARS } from "../../tickets/list/use-workspace-search.ts";
import { countText } from "../search-model.ts";
import type { PaletteState, RowContext } from "../SearchPalette.types.ts";
import { containerKeyDown, keyHandlerOf } from "./palette-keys.ts";

/**
 * What the palette derives from its state for its rows, its keys and its count. PURE.
 * @param state everything the palette's parts read
 */
export function viewOf(state: PaletteState) {
  const { results, shell, chosen } = state;
  const active = Math.min(chosen, Math.max(results.rows.length - 1, 0));
  const searching = results.asking && results.search.searching;
  const context: RowContext = { query: results.recent ? "" : results.query, queue: shell.queue.data, onActive: state.setChosen, onOpen: state.openers.openTicket, onRun: state.openers.rememberRun };
  const count = countText({ query: results.query, searching, refused: results.search.refusal !== null, count: results.rows.length, minChars: SEARCH_MIN_CHARS });
  return { active, searching, context, count, onKey: keyHandlerOf(state, active), onKeyDown: containerKeyDown(state.trapKey) };
}
