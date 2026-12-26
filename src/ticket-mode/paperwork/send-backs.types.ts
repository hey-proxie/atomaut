/** `at` is when the review was posted, or the head held. `unnamed` is a review with no `Send-back:` line, counted as code. `reason` is the word of its `Reason:` line, absent when it gave none or one not on the list. */
export type SendBack = Readonly<{ at: number; url: string; head: string; kind: "code" | "paperwork" | "held"; unnamed?: true; reason?: SendBackReason }>;

/** Why a reviewer sent a pull request back (HEY-440). */
export type SendBackReason = "untested" | "acceptance" | "contract" | "paperwork" | "other";

/** The counts of one window. `unnamed` is part of `code`, and `held` is beside the send-backs, not one of them. */
export type SendBackCounts = Readonly<{ code: number; paperwork: number; unnamed: number; held: number }>;

/** A review body and the reason its test expects of it. */
export type ReasonCase = { name: string; body: string; reason: string | undefined };
