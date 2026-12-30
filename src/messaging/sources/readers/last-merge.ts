/** The newest merge into `main`. */
import { answerOf, isPullAnswer } from "../stall.ts";
import { asArray } from "./as-array.ts";
import type { Repository } from "./repository.types.ts";

const MERGED_PULLS_WINDOW = 30;

/**
 * The newest merge into `main`, by the pull request's own `merged_at`. NOT the newest commit: `main` carries "Merge origin/main into <branch>"
 * commits that came in with a branch, and a clock built on them would read a merge that never happened. Closed pulls come back by last
 * update, which a merge sets, so the newest merge is among the first of them.
 * @param options the GitHub reads and the repository
 * @param options.github the GitHub reads
 * @param options.repo the repository the pulls are in
 */
export async function readLastMerge({ github, repo }: Repository): Promise<number> {
  const pulls = asArray(await github.api(`repos/${repo}/pulls?state=closed&base=main&sort=updated&direction=desc&per_page=${MERGED_PULLS_WINDOW}`), "pulls");
  const merged = pulls.map((pull) => Date.parse(String(answerOf(pull, isPullAnswer).merged_at))).filter(Number.isFinite);
  if (merged.length === 0) throw new RangeError(`none of the ${MERGED_PULLS_WINDOW} most recently updated closed pull requests was merged, so no merge time is known`);
  return Math.max(...merged);
}
