/**
 * The pull-request state of a remote branch, from one listing with a query per branch the listing does not hold.
 */

import type { BranchedPullState, PullState } from "../plugins/contracts/code-host-rows-facts.types.ts";
import { rows } from "../plugins/rows.ts";
import { REPO } from "../project/project-identity.ts";
import type { RefStateReader } from "../row-reachability.types.ts";

/**
 * ONE LISTING, NOT ONE CALL PER REF — with a per-ref fallback so a truncated page cannot lie.
 *
 * The region half can name a dozen branches for one file (`ci.yml` currently has six), and a `gh` call
 * each would make the tool slow enough that people stop running it before dispatching, which is the
 * failure `row-claim` exists to prevent. So the map is built once, on the first ref that needs it.
 *
 * BUT A BOUNDED LISTING IS THE DEFECT THIS SESSION HAS CORRECTED MOST: a page that stops short would
 * report a real PR as `no PR`, which is the *worse* direction here — it turns "wait for it" into
 * "nobody is coming". So a ref MISSING from the map is not answered from the map; it falls through to
 * the authoritative per-ref query. Truncation then costs an extra call and never a wrong answer.
 */

/**
 * The PR state of a ref. A closed PR means nobody is coming and an open one means wait, so the state is reported rather than a bare blocked. Nothing links a branch to the row that replaced it except prose, and inferring that link would be the coarse guess this tool avoids, so the reader draws the line. A ref with no PR is not an error, and an unreadable answer says so rather than implying none.
 *
 * The listing is read on the first ref that needs it and kept for the rest of this walk, so one run lists the PRs once.
 *
 * @returns the reader of the PR state of a remote ref, as origin/<branch>
 */
export function prStateReader(): RefStateReader {
  let listing: Map<string, string[]> | undefined;
  return (ref: string): string => {
    const branch = ref.replace(/^origin\//, "");
    listing ??= loadPrStates();
    const known = listing.get(branch);
    if (known) return known.join(", ");
    return branchPrState(branch);
  };
}

function branchPrState(branch: string): string {
  try {
    return describePulls(rows().pullStatesOfBranchIn({ repo: REPO, branch }));
  } catch {
    return "PR state unreadable";
  }
}

function describePulls(found: PullState[]): string {
  if (found.length === 0) return "no PR";
  return found.map((pr) => `PR #${pr.number} ${pr.state}`).join(", ");
}

/** The states of the pull requests by branch. A listing that cannot be read gives an empty map, so each ref is asked for by itself and none is reported as having no pull request because one call failed. */
function loadPrStates(): Map<string, string[]> {
  const loaded = new Map<string, string[]>();
  try {
    addPrStates(loaded, rows().pullStatesOf({ repo: REPO, limit: 400 }));
    return loaded;
  } catch {
    return loaded;
  }
}

function addPrStates(loaded: Map<string, string[]>, pulls: BranchedPullState[]): void {
  for (const pr of pulls) {
    const key = pr.headRefName;
    loaded.set(key, [...(loaded.get(key) ?? []), `PR #${pr.number} ${pr.state}`]);
  }
}
