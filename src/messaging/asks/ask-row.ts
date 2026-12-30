/** Which row an ask belongs to, what its ledger lines record of that, and when it cannot be sent. */
import type { AsksState } from "./ask-fold.types.ts";
import type { AskFieldsOptions, AskKeyOptions } from "./ask-row.types.ts";

/** `<kind>:<repo>#<number>`, as `requestKey` spells it (`sources/requests/request-key.ts`); `asks.test.ts` pins the two together, because this leaf may not import it. */
const ROW_KEY = /^[a-z]+:([^#\s]+)#(\d+)$/;

/**
 * The fields an ask's lines carry: the record `foldAsks` reads and the audit checks. Absent for a line that is not an ask's.
 * @param state the asks folded so far
 * @param options the line's key, its kind and its row-less reason
 * @param options.key the key the line is written under
 * @param options.kind the kind of the line
 * @param options.rowLess the reason the key names no row, or null
 */
export function askFields(state: AsksState, { key, kind, rowLess }: AskFieldsOptions): Record<string, unknown> {
  const current = state.asks.get(key);
  const episode = (state.episodes.get(key) ?? 0) + 1;
  const askId = kind === "first" || current === undefined ? `${key}:${episode}` : current.askId;
  return { askId, row: rowOf(key), rowLess: rowOf(key) === null ? rowLess : null };
}

/**
 * Returns `repo#number` for a key that names a row, or null: an incident is the whole org's, not one row's
 * @param key the line's key
 */
export function rowOf(key: string): string | null {
  const match = ROW_KEY.exec(key);
  return match === null ? null : `${match[1]}#${match[2]}`;
}

/**
 * The reason an ask cannot be sent, or null: an ask belongs to a row, or its kind says why it does not.
 * @param options the ask's key and its row-less reason
 * @param options.key the ask's key
 * @param options.rowLess the reason the key names no row, or null
 */
export function refusalFor({ key, rowLess }: AskKeyOptions): string | null {
  if (rowLess !== null || rowOf(key) !== null) return null;
  return `ask not sent: key ${JSON.stringify(key)} names no row and its kind declares no row-less reason, so it could not be ticked or listed against anything`;
}
