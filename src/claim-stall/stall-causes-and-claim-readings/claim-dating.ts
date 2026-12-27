/** When a claim's stall clock starts and which merged pull request counts as its holder's landed work: the claim record, the session label's date and the holder's comments. */

import { subjectMention } from "../../review/review-attribution.ts";

/**
 * (#3076) A PULL REQUEST'S NUMBER AS A PERSON READS IT: `#38` for the home repository, `agent-org#38` for another tracked one, because `#38` alone
 * opens the home repository's. Every spelling of a release's pull request -- the order's prompt here, the comment `wake.ts` leaves on the row --
 * goes through this and the two below, so no sentence can name one without saying which repository it is in.
 * @param number the pull request's number
 * @param repositoryKey the key of the repository it is in, or undefined for the home repository
 */
export function prMention(number: number, repositoryKey: string | undefined): string {
  return subjectMention({ repoKey: repositoryKey, number });
}
