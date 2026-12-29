/**
 * A pull request as its reviewer's judge and the gate's verdict prompt read it: the shape `gh pr view --json` gives, and what the host adds to say how it judged. A field the host did not say is absent.
 */
import type { PullViewFields, RollupCheck } from "./code-host-rows/answer-shapes.types.ts";

/** One review of the pull request as `gh pr view --json reviews` states it. */
export type ViewReview = { state?: string; body?: string; commit?: { oid?: string }; submittedAt?: string; author?: { login?: string } };

/** When a check of the head's rollup started or completed (`event` says which), in ms. */
export type ViewCheckEvent = { name: string; event: string; at: number };

/**
 * The pull request's view. `checksCut` says why its check list could not be read whole, `requiredChecks` names the checks the head was judged by, `labels` are the names of its labels (absent when the list is cut), and
 * `repoKey` is the key of the pull request's repository, which the reviewer's board adds.
 */
export type ReviewedPull = Readonly<Omit<PullViewFields, "labels" | "statusCheckRollup" | "author">> & Readonly<{
  author?: { login?: string; is_bot?: boolean };
  reviews?: ViewReview[];
  statusCheckRollup?: RollupCheck[];
  checkEvents?: ViewCheckEvent[];
  checksCut?: string;
  requiredChecks?: readonly string[];
  labels?: readonly string[];
  repoKey?: string;
  patchIds?: Readonly<Record<string, string>>;
}>;

/** A {@link ReviewedPull} whose number is known, as an order that names the pull request needs it. */
export type NumberedPull = ReviewedPull & Readonly<{ number: number }>;
