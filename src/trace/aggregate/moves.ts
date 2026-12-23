/** The two packages that left the primary repository, and where each week's rows sit against the move: before it, after it, or in its week, by the paths each row's pull requests changed. */
import { type rowFigures, cutFigures } from "./row-figures.ts";
import { weekStart } from "./tallies.ts";
import type { MergedRow, Move } from "./report-types.ts";

export const MOVES = [
  { name: "agent-org", repo: "a11ign/agent-org", row: 2974, oldDir: "packages/agent-org/" },
  { name: "lab", repo: "a11ign/lab", row: 2703, oldDir: "packages/lab/" },
];

/**
 * One move's reading of one week. `side` is `before`, `move-week` (the week that holds the move: on neither side), `after`, or `not held` when the move's time was not read.
 * @param input the move and the week's rows
 * @param input.move the package that left the repository
 * @param input.start the Monday the week starts at, in milliseconds
 * @param input.rows the week's merged rows, as figures
 * @param input.merged the week's merged rows
 * @param input.rowRepo the primary repository, `org/name`
 * @param input.pullPaths the changed paths of each pull request, by `<repo>#<number>`
 * @param input.held the store's first transcript time and why it is known
 */
export function moveOfWeek({ move, start, rows, merged, rowRepo, pullPaths, held }: { move: Move; start: number; rows: ReturnType<typeof rowFigures>[]; merged: MergedRow[]; rowRepo: string; pullPaths: Map<string, string[]>; held: Parameters<typeof cutFigures>[1]; }) {
  const base = { name: move.name, row: move.row, at: move.at };
  if (move.at === null) return { ...base, side: ("not held" as const), cut: null, placed: null };
  const moveWeek = weekStart(move.at);
  if (start === moveWeek) return { ...base, side: ("move-week" as const), cut: null, placed: null };
  if (start > moveWeek) return { ...base, side: ("after" as const), cut: cutFigures(rows.filter((row) => row.repo === move.repo), held), placed: null };
  const placed = { package: 0, mixed: 0, other: 0, unread: 0 };
  const sorted = merged.filter((candidate) => candidate.repo === rowRepo).map((entry) => ({ row: entry.row, where: placement(entry, { move, pullPaths }) }));
  for (const { where } of sorted) placed[where] += 1;
  const ownRows = new Set(sorted.filter(({ where }) => where === "package").map(({ row }) => row));
  return { ...base, side: ("before" as const), cut: cutFigures(rows.filter((row) => ownRows.has(row.row)), held), placed };
}

/**
 * Where a row merged in the primary repository belongs to a package that has since left it, by what its pull requests changed: `package` when every changed path of every pull request is under the
 * package's old directory, `mixed` when some are and some are not, `other` when none is, `unread` when the paths of one of its pull requests were not read.
 * @param merged the merged row to place
 * @param options the package that left and the changed paths of each pull request
 * @param options.move the package that left the repository
 * @param options.pullPaths the changed paths of each pull request, by `<repo>#<number>`
 */
function placement(merged: MergedRow, { move, pullPaths }: { move: Move; pullPaths: Map<string, string[]>; }): "package" | "mixed" | "other" | "unread" {
  const lists = merged.pulls.map((pull) => pullPaths.get(`${merged.repo}#${pull}`));
  if (lists.some((paths) => paths === undefined || paths.length === 0)) return "unread";
  const paths = lists.flatMap((list) => (list as string[]));
  const inside = paths.filter((path) => path.startsWith(move.oldDir)).length;
  if (inside === paths.length) return "package";
  return inside > 0 ? "mixed" : "other";
}
