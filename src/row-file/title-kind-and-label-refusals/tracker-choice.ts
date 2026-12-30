/**
 * Which tracker a filing writes to: the project's own, and whether two declared trackers are the same one.
 */
import { homeProjectDeclaration } from "../../project/project-config.ts";
import type { Tracker } from "../issue-body-and-region-checks.types.ts";

/**
 * The project's own tracker, the first declared, which is also what `REPO`, `PROJECT_OWNER` and `PROJECT_NUMBER` name. Promotion
 * (`--promote=`) and `--board=` act on a row that already exists, found by its number in this tracker; filing takes the one
 * `rowTracker` names.
 */
export const homeTracker = (): Tracker => homeProjectDeclaration().tracker[0];

/**
 * Whether two trackers name the same repository and the same board.
 * @param a the first tracker
 * @param b the second tracker
 */
export const isSameTracker = (a: Tracker, b: Tracker): boolean => a.repo === b.repo && a.board.owner === b.board.owner && a.board.number === b.board.number;
