import type { RetireHow } from "../../plugins/contracts/reviewer.types.ts";
import type { ReviewerPort } from "../reviewer-port/reviewer-port.ts";

/** A pull request's reviewer, at `head` or at any head. */
export type Review = Readonly<{ reviewer: ReviewerPort; pr: string; head?: string }>;

/** A pull request to retire, and how the retire is asked. */
export type Retired = Readonly<{ pr: string; how?: RetireHow }>;
