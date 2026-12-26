import type { Inventory } from "./gh-call-inventory.types.ts";

/** What a file may hold in the baseline: its spawn sites and its call shapes. */
export type Allowance = { spawns: number; calls: number };

/** The committed baseline: each file outside the plugin that may hold `gh` calls, with its allowance. */
export type Baseline = { files: Record<string, Allowance> };

/** A baseline judged against a scanned tree: the baseline, the offenders found, and the inventory they came from. */
export type JudgedRun = { baseline: Baseline; found: string[]; inventory: Inventory };
