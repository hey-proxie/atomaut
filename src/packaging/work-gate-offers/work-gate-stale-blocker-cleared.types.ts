import type { blockerClearedReading } from "../../work-gate/tick/tick-decisions-and-flags.ts";

/** A comment on a row or pull request, as the claim-stall tick reads it. */
export type Comment = { body: string; createdAt: string; author: { login: string } };
/** A pull request of another repository, as these tests describe it. */
export type Pr = { number: number; headRefName: string; title?: string; createdAt?: string; mergedAt?: string; labels?: { name: string }[]; repoKey?: string };
/** The claim facts the tick hands to `blockerClearedReading`. */
export type Facts = Parameters<typeof blockerClearedReading>[1] extends infer R ? (R extends { claimFacts?: infer F } ? F : never) : never;
/** The clock a test pins while it runs its body. */
export type ClockBody = () => void;
/** The cause of an order, which is all a blocker-cleared check looks at. */
export type OrderWithCause = { cause: string };
/** An order the claim-stall tick makes, reduced to its cause and key. */
export type TypedOrder = { cause: string; causeKey: string; };
/** Where the holder's row and its pull request are, for a population of the claim-stall tick. */
export type Placement = "home" | "elsewhere" | "other-tracker";
/** Whether the holder has an open pull request for the row, and whether a check on it is failing. */
export type PopulationOptions = { withPr: boolean; red?: boolean };

/** One reading to take: the pull requests, comments and closings the blocker-cleared read is given. */
export interface Scenario {
  claimed?: number; comments?: Comment[]; openElsewhere?: Pr[]; mergedElsewhere?: Pr[]; elsewhereUnread?: boolean; closings?: Map<number, number>; closingsUnread?: boolean;
  /** `false`: do not pass the facts at all (today's caller). */
  facts?: boolean;
  /** The clock `blockerClearedReading` is asked at. */
  now?: number;
}
