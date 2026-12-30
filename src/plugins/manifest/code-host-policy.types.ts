/** What core decides about what a code host reports. */
import type { PrCheck, PrLabel } from "../../pulls/pr-state/red-pr.types.ts";
import type { ReviewTrust } from "../contracts/code-host/review.types.ts";
import type { ReviewedPull } from "../contracts/code-host-review-view.types.ts";

/**
 * What core decides about what a code host reports, which a code host plugin reads GitHub's data with and does not own (A11-160): which of a pull request's checks are red
 * (`red-pr.ts`, which row mode shares), which of two runs of a check is the newer, and how a reviewer judges a pull request. `review()` is asked once per read, and THROWS the gate's
 * refusal on a host where the reviewer's gate does not load, as the read always did.
 */
export type CodeHostPolicy = Readonly<{
  /** The checks of `pr`, a pull request, from the rollup of its runs and contexts, that are red, each with when it failed (epoch ms, or NaN). */
  redChecksOf(pr: Readonly<{ rollup: readonly PrCheck[]; labels: readonly PrLabel[] }>): readonly Readonly<{ name: string; failedAt: number }>[];
  /** Whether check run `candidate` is at least as new as `baseline`, which decides the newest run of a check name. */
  isAtLeastAsNew(candidate: Readonly<Record<string, unknown>>, baseline: Readonly<Record<string, unknown>>): boolean;
  review(): ReviewJudge;
  /**
   * The identities core writes and reads the review claim's commit status as (A11-172), each with the code host role it acts as, the access it needs (`write` to post a claim and its release, `read` to
   * list them) and the environment core runs it with. Empty on a machine that starts no reviewer, and then a code host checks nothing of it. A code host's doctor rows ask each identity whether it can.
   */
  claimIdentities: readonly Readonly<{ role: string; access: "read" | "write"; env: Readonly<Record<string, string>> }>[];
}>;

/**
 * How a reviewer judges a pull request, as the gate's modules decide it: the `--json` fields it reads by, whether the author is the org's own, and whether the checks settled green.
 * `required` is the names of the checks the branch requires (A11-175), or null when they were not read or could not be: then every check counts. `settledOf` counts only the required checks,
 * and `unrequiredRedOf` names the checks that failed and are not required, which hold nothing.
 */
export type ReviewJudge = Readonly<{
  fields: string;
  trustOf(pr: ReviewedPull): ReviewTrust;
  settledOf(pr: ReviewedPull, required: readonly string[] | null): boolean;
  unrequiredRedOf(pr: ReviewedPull, required: readonly string[] | null): readonly string[];
}>;
