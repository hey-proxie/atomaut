import type { CheckContextNode } from "../pull-node.types.ts";

/** The checks of a head's rollup as far as they were read, and whether more follow. */
export type RollupSummary = Readonly<{ checks: readonly CheckContextNode[]; cut: boolean }>;
