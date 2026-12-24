// @ts-check
/**
 * The Settings page's search: which rows a query leaves in each group, matching the key or the explanation, ignoring case.
 * It imports nothing and uses no Node API, because `ui-server.ts` serves this file to the browser with its types stripped.
 */

/** The part of a settings row a search reads: its name and what it says. */
export type Searchable = Readonly<{ key: string; explanation: string }>;

/** A group of settings rows, as the Settings page draws it. */
export type Searched<T extends Searchable> = Readonly<{ group: string; rows: readonly T[] }>;

/**
 * The groups as the query leaves them, in their order: every group stays, holding only the rows that match.
 * The query is matched as a plain substring, never a pattern, so a typed `(` is a character and not an error.
 * @param groups the settings groups, each with its rows, in the order the page draws them
 * @param query the text typed in the search box; an empty one leaves every group and row
 */
export function searchGroups<T extends Searchable>(groups: readonly Searched<T>[], query: string): Searched<T>[] {
  if (query === "") return [...groups];
  const wanted = query.toLowerCase();
  const matches = (row: Searchable) => row.key.toLowerCase().includes(wanted) || row.explanation.toLowerCase().includes(wanted);
  return groups.map(({ group, rows }) => ({ group, rows: rows.filter(matches) }));
}
