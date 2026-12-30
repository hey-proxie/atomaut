/**
 * The pull requests that stand for one row: the one that closes it, and the one that declares it delivers it.
 */

import { factOf } from "../../../lib/unreadable.ts";
import type { Unreadable } from "../../../lib/unreadable.types.ts";
import { gh, lookup } from "../../../merge-guard/lookups.ts";
import { rows } from "../../../plugins/rows.ts";
import { REPO } from "../../../project/project-identity.ts";
import type { ClosingPrRead, DeliveringPrRead, RowsLookupSeams } from "./row-pulls.types.ts";

/** A `Delivers:` line of its own, the way `Acceptance:` and `Closes:` are lines of their own. */
const DELIVERS_LINE = /^[ \t]*(?:\*\*)?Delivers:(?:\*\*)?[ \t]*(.*)$/gim;

const ROW_REFERENCE = /#(\d+)\b/g;

/**
 * The pull request that declared it delivers this row, with the paths it actually changes, or `undefined` when nothing declared a delivery.
 * It is read off GitHub's own cross-reference timeline rather than a search over pull request bodies, because those events are computed server-side and have no search index to lag behind an edit. The timeline is only the candidate set, and `deliveredRowsDeclaredBy` is the filter. A cross-reference from an issue arrives as an empty object, so the number is what tells a pull request apart. The most recent declaring pull request wins, because a redone delivery declares itself again and the newest describes the tree now.
 * Both reads go to the end of their connection, with no time window, because a window gave a silent wrong answer. A pull request that delivers the row without saying so stays out, which is the safe case, and the refusal names the line to add. It cannot see whether a non-commit step happened, since the row stays open until a person meets its own done-when.
 * {@link Unreadable} on a failed lookup, and `undefined` when nothing declared a delivery, because "could not ask" and "nobody declared one" are different states.
 *
 * @param issueNumber the row's issue number
 * @param dependencies the lookup's seams: the runner and the tracker
 * @param dependencies.run runs a `gh` command and returns what it printed
 * @param dependencies.repo the tracker the row lives in
 */
export function lookupDeliveringPr(issueNumber: number, { run = gh, repo: repository = REPO }: RowsLookupSeams = {}): DeliveringPrRead | Unreadable | undefined {
  return factOf(lookup(() => {
    const declaring = rows().crossReferencingPullsOf({ repo: repository, number: issueNumber, run })
      .filter((source) => source.number !== undefined
        && deliveredRowsDeclaredBy(source.body ?? "").includes(issueNumber));
    if (declaring.length === 0) return undefined;
    const pr = declaring.at(-1);
    if (pr === undefined) return undefined;
    const number = (pr.number as number);
    return { number, state: (pr.state as DeliveringPrRead["state"]), changedPaths: rows().changedPathsOfPull({ repo: repository, number, run }) };
  }), `the pull requests that declare row ${issueNumber}`);
}

/**
 * The rows a pull request body declares it delivers. A `Delivers:` line of its own, like every other body field this repository parses, so a row number cited in prose declares nothing.
 * More than one row per line is taken (`Delivers: #2000, #2002`), because one pull request can carry two rows' commits, and a grammar that silently took only the first would clear one row and hold the other with nothing to say why.
 *
 * @param body a pull request body, possibly empty
 * @returns every row number declared, in declaration order, without repeats
 */
export function deliveredRowsDeclaredBy(body = ""): number[] {
  const declared: Set<number> = new Set();
  const declarations = body.matchAll(DELIVERS_LINE);
  for (const [, list] of declarations) {
    for (const [, number] of list.matchAll(ROW_REFERENCE)) declared.add(Number(number));
  }
  return [...declared];
}

/**
 * The pull request that would close `issueNumber`, and its state, or `undefined` when none closes it, or {@link Unreadable} on a failed lookup.
 * It is found through GitHub's own closing references, not a `session:` label, which is a manual hold most open pull requests never carry, nor a branch name, which does not always encode its issue. The most recent reference wins, because an issue can gather more than one closing pull request over its life and the newest is the one that matters now.
 * It reports the state only, not the checks' colour. `isInBuild` treats an abandoned pull request and no pull request alike.
 *
 * @param issueNumber the row's issue number
 * @param dependencies the lookup's seams: the runner and the tracker
 * @param dependencies.run runs a `gh` command and returns what it printed
 * @param dependencies.repo the tracker the row lives in
 */
export function lookupClosingPrHealth(issueNumber: number, { run = gh, repo: repository = REPO }: RowsLookupSeams = {}): ClosingPrRead | Unreadable | undefined {
  return factOf(lookup(() => {
    const nodes = rows().closingPullsOf({ repo: repository, number: issueNumber, run });
    if (nodes.length === 0) return undefined;
    const pr = nodes.at(-1);
    if (pr === undefined) return undefined;
    return { number: pr.number, state: pr.state };
  }), `the pull requests that close row ${issueNumber}`);
}
