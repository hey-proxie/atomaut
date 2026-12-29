// @ts-check
import type { PoolContext } from "../../pool/pool-context.ts";
import type { ReviewerPort,ReviewState } from "../../reviewer-port/reviewer-port.ts";

/** A state that is read again for a look, when it was not given. */
export type ReadForLookRequest = Readonly<{ ctx: PoolContext; reviewer: ReviewerPort; url: string; given: ReviewState | undefined }>;
