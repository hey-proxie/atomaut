import type { ReviewerPort } from "../../../reviewer-port/reviewer-port.ts";
import type { PoolContext } from "../../pool-context.ts";

/** The context and reviewer a refused block is read with. */
export type RefusedBlockGiven = Readonly<{ context: PoolContext; reviewer: ReviewerPort }>;
