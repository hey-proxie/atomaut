import type { DistributionTrap } from "./distribution-trap.types.ts";

/** What the hygiene report measured, read once and rendered as rows. */
export type Measured = { trees: string[]; nmStates: string[]; venvStates: string[]; nmRealBytes: number; venvRealBytes: number; runsBytes: number; diskFreeKb: number; trap: DistributionTrap };
