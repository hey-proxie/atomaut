/** The fixtures the tests of `review-dispute.test.ts` share with the tests moved out of it. */

import { dispute,DISPUTED_HEAD, proposedRow } from "./own-pr-health-fixture.ts";

export const disputedRow = { ...proposedRow, number: 2099, openPrNumber: 2105,
  openPrReview: { number: 2105, head: DISPUTED_HEAD, reviewDecision: "CHANGES_REQUESTED", dispute } };
