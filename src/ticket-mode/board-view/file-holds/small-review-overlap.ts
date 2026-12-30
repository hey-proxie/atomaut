// @ts-check
/** module: the one shared file in review that holds no run (HEY-297) -- PURE. Like the rest of `board-view/`, it is sent to the browser as one script. */
import { openPulls, type ViewEntry } from "../view-types-and-filters.ts";
import type { OverlapHit } from "./overlap-hold.types.ts";

/**
 * Whether the runs a queued run overlaps (`hits`) hold it back by too little to wait for: each is in review ({@link isInReview}), and all of them together share exactly one file with it, which is a file and not a folder. A hit that names no
 * file (a repository-wide claim, or a pull request whose files are not read) shares more than is known, so it holds. PURE.
 *
 * WHY ONE: of this repository's merged pull requests that were open at the same time (2026-12-22), pairs that shared one source file clashed in git in 14% of cases, and pairs that shared two or more in 74%. The conflict round the board
 * already starts brings the later run up to date.
 */
export function isSmallReviewOverlap(hits: readonly OverlapHit[]): boolean {
  if (hits.some(({ holder, shared }) => !(shared.length > 0 && isInReview(holder)))) return false;
  const files = new Set(hits.flatMap(({ shared }) => shared));
  const [only] = files;
  return files.size === 1 && !only.endsWith("/");
}

/** Whether `run` is not at work, no round of it is queued, and it has open pull requests whose lists of files are read and whole (an empty name marks a list cut short). PURE. */
function isInReview(run: ViewEntry): boolean {
  const pulls = openPulls(run);
  return run.phase === "finished" && pulls.length > 0 && pulls.every(({ url }) => run.pullFiles?.[url]?.includes("") === false);
}
