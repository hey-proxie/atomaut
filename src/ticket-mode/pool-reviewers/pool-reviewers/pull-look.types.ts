// @ts-check
import type { PoolContext } from "../../pool/pool-context.types.ts";
import type { ReviewerPort,ReviewState } from "../../reviewer-port/reviewer-port.ts";

/** A look at a pull request: its reviewer, and what the look was given. */
export type PullLook = { ctx: PoolContext; reviewer: ReviewerPort; url: string; given?: Readonly<{ state?: ReviewState; early?: boolean }> };

/** What a look at a pull request reads: its state and any unposted word. */
export type PullReading = { state: ReviewState; unposted: string | null };

/** Whether a pull request's reviewer was checked, and what asks again. */
export type ReviewerLookNote = Readonly<{ isChecked: boolean; nextLook: "watch" | "sweep" }>;
