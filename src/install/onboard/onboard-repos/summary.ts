/** What the picker says before it returns. */
import type { Row } from "../onboard-repos.types.ts";
import type { Surroundings } from "../onboard-surroundings.types.ts";

/**
 * The summary: a header, one line for each repository (a mark, the name the host file holds, the path and how it came to be), and the outcome.
 * @param rows the rows to list, in any order
 * @param surroundings what shows a path, with the home folder as `~`
 */
export function summaryOf(rows: readonly Row[], surroundings: Pick<Surroundings, "shown">): string {
  const sorted = rows.toSorted((a, b) => a.name.localeCompare(b.name));
  const nameWidth = Math.max(0, ...sorted.map(({ name }) => name.length));
  const pathWidth = Math.max(0, ...sorted.map(({ path }) => surroundings.shown(path).length));
  const lines = sorted.map(({ ok, name, path, how }) => `  ${ok ? "✓" : "✗"} ${name.padEnd(nameWidth)}  ${surroundings.shown(path).padEnd(pathWidth)}  ${how}`);
  const going = sorted.filter(({ ok }) => ok).length;
  return ["Repositories", "", ...lines, "", `${going === 1 ? "1 repository goes" : `${going} repositories go`} into the host file.`].join("\n");
}
