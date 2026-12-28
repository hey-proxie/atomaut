/** The most `gh pr list` returns in one read. A list AT this length may be cut short, so it is no reading (`null`), never a complete list. */
export const OPEN_PULLS_LIMIT = 200;

import type { OpenPullRead, RowsRun } from "../../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";

/**
 * THE OPEN PULL REQUESTS OF `repo`, or `null` for "could not ask": a refused `run`, an answer that does not parse, and a list at `OPEN_PULLS_LIMIT`.
 * `null` is never "nothing is open" (#1286): a caller that refuses on an open pull request must not read a failed read as an empty list.
 * The spawn stays with the `run` the caller hands in; `index.test.ts` holds this folder to naming no `gh`.
 * @param repository the repository whose open pull requests are read
 * @param run the injected runner that executes `gh` for the caller
 */
export function openPullsOf(repository: string, run: RowsRun): OpenPullRead[] | null {
  try {
    const pulls = JSON.parse(run(["pr", "list", "--repo", repository, "--state", "open", "--limit", String(OPEN_PULLS_LIMIT), "--json", "number,body"]));
    return withinLimit(pulls);

  } catch (error) {
    void error;
    return null;
  }
}

/** The `pulls` answered, or `null` when they are not a list or fill `OPEN_PULLS_LIMIT`. */
function withinLimit(pulls: OpenPullRead[]): OpenPullRead[] | null {
  if (!Array.isArray(pulls)) return null;
  return pulls.length < OPEN_PULLS_LIMIT ? pulls : null;
}
