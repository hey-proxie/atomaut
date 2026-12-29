/** The search for a pull request that is the row's deliverable, in the row's repository and in those its Region names. */
import type { PrPredicate, RefusalStopBound, RegionClaim, ScanResult, Seams, StopPr } from "../agents/worker-stop-hook.types.ts";
import { thrownFields } from "../lib/thrown.ts";

/**
 * The repositories the row's Region names other than its own, or the first line of why the Region could not be read.
 * @param claim the row's claim
 * @param claim.repo the row's tracker repository
 * @param claim.row the row's number
 * @param seams the host's answers
 */
export function otherRegionRepos(claim: RegionClaim, seams: Seams): string[] | string {
  try {
    return seams.regionRepos(claim).filter((repository) => repository !== claim.repo);
  } catch (error) {
    return errorText(error);
  }
}

export function ownedByRowOf({ session, claim, seams }: RefusalStopBound): PrPredicate {
  const mine = { row: claim.row, branch: null, session, trackerRepo: claim.repo, soleHolder: true } as const;
  return (pr) => (pr.state === "OPEN" || pr.state === "MERGED") && seams.owns(mine, pr);
}

/**
 * The repositories the row's `## Region` names that are not the row's own, each asked for its open pull requests: `owned` is true the moment one of them
 * holds a pull request the row owns, and `unread` names the repositories whose pull requests could not be read.
 * @param elsewhere the other repositories the Region names
 * @param seams the host's answers
 * @param isOwnedByRow the test a pull request is the row's deliverable A row whose work goes to a repository its Region does not name reads as having no pull request, so it is refused up to the bound and then allowed; the declaration is the way out, and it is what the message names.
 */
export function scanElsewhere(elsewhere: string[], seams: Seams, isOwnedByRow: PrPredicate): ScanResult {
  const unread: string[] = [];
  for (const repository of elsewhere) {
    const listed = prsOrFailure(repository, seams);
    if (typeof listed === "string") {
      unread.push(`${repository} (${listed})`);
    } else if (listed.some(isOwnedByRow)) {
      return { owned: true, unread };
    }
  }
  return { owned: false, unread };
}

/**
 * The pull requests of `repository`, or the first line of why they could not be read.
 * @param repository the repository whose pull requests are read
 * @param seams the host's answers
 */
export function prsOrFailure(repository: string, seams: Seams): StopPr[] | string {
  try {
    return seams.prs(repository);
  } catch (error) {
    return errorText(error);
  }
}

/**
 * The first line of `error`'s stderr or message, for an allowance that says a read failed.
 * @param error whatever a seam threw
 */
function errorText(error: unknown): string {
  return String(thrownFields(error).stderr ?? thrownFields(error).message ?? error).split("\n", 1)[0];
}
