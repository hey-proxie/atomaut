// @ts-check
/** What the overlap search and the card make of the paths a merged pull request moved (HEY-444). Sent to the browser as the rest of `board-view/` is. */
import type { ViewEntry } from "./view-types-and-filters.ts";
import type { MovedPath } from "./moved-paths.types.ts";

/**
 * `paths` as the run `entry` claims them now: a renamed path by its new name, and one with no new name left out, each once. PURE.
 * @param entry the run, whose moved paths the board stamped on it
 * @param paths repository-prefixed paths of its plan or its ticket's Region
 */
export function throughMoves(entry: Pick<ViewEntry, "movedPaths">, paths: readonly string[]): string[] {
  const moved = new Map((entry.movedPaths ?? []).map((move) => [move.from, move.to]));
  const now = paths.flatMap((path) => {
    const to = moved.get(path);
    return to === undefined ? [path] : (to === null ? [] : [to]);
  });
  return [...new Set(now)];
}

/** How a plan's stamp names one move, by its path `from` and its `commit`, so it never counts again for that plan. PURE. */
export const moveKey = ({ from, commit }: Pick<MovedPath, "from" | "commit">): string => `${from}@${commit}`;

/** The `path` of a move without its repository. PURE. */
const shownPath = (path: string): string => path.slice(path.indexOf(":") + 1);

/** `others` more paths than the one a line names, or nothing for none. PURE. */
const andMore = (others: number): string => (others > 0 ? ` and ${others} more` : "");

/**
 * The card's line on the paths of the run `entry` that a merged pull request moved: the first, how many more, the pull request and what the board did. Null when nothing moved. PURE.
 * @param entry the run
 */
export function movedLine(entry: Pick<ViewEntry, "plan" | "movedFor" | "movedPaths">): string | null {
  const planning = entry.plan === undefined ? [] : (entry.movedFor ?? []);
  if (planning.length > 0) {
    const [gone] = [...planning.filter(({ to }) => to === null), ...planning];
    return `planning again: #${gone.pull} moved \`${shownPath(gone.from)}\`${andMore(planning.length - 1)}`;
  }
  const [first, ...rest] = entry.movedPaths ?? [];
  if (first === undefined) return null;
  const named = `\`${shownPath(first.from)}\`${andMore(rest.length)}`;
  if (first.to !== null) return `${named} is now \`${shownPath(first.to)}\` (#${first.pull}): overlaps are checked on the new name`;
  return `${named} is gone (#${first.pull}): ${goneDid(first)}`;
}

/** What the board did about the gone path of `move`. PURE. */
function goneDid(move: MovedPath): string {
  if (move.replan === "due") return "it holds no ticket, and the plan is written again before the worker starts";
  if (move.replan === "cannot") return "it holds no ticket, and the board cannot write this plan again";
  return "it holds no other ticket";
}
