// @ts-check
import type { PoolContext } from "../../pool/pool-context.types.ts";
import type { ReviewerPort, ReviewerRef } from "../../reviewer-port/reviewer-port.ts";

/** The closing pull requests and the reviewer to retire. */
export type ClosingLook = { ctx: PoolContext; reviewer: ReviewerPort; key: string; ref: ReviewerRef };

/** A pull request whose reviewer is retired when it closes. */
export type RetireLook = { ctx: PoolContext; reviewer: ReviewerPort; url: string };
