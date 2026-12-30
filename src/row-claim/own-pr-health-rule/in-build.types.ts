import type { PrReviewHealth } from "./review-health.types.ts";

/**
 * A pull request that declares it delivers this row without closing it, and whether it actually proposes one of the row's own Region paths.
 * `Closes:` cannot express a row whose done-when needs a step after the merge, such as a host install, so the pull request declares `Delivers:` in its body instead. A bare cross-reference is too loose, since a pull request that merely mentions a row is one too, so the declaration is what separates a delivery from a mention. The declaration is honoured only with a changed Region path, because a declaration alone is a claim by its own author.
 */
export type DeliveringPr = { state: "OPEN" | "MERGED" | "CLOSED", proposesRegionPath: boolean };

export type RowFacts = { number: number, declaresPaths: boolean, subIssues: number,
  closingPr: { state: "OPEN" | "MERGED" | "CLOSED" } | undefined,
  deliveringPr?: DeliveringPr, openPrNumber?: number,
  openPrReview?: PrReviewHealth,
  body?: string, labels?: (string | { name?: string })[],
  blockedBy?: { nodes?: { number?: number, state?: string }[] } };
