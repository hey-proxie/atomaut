import type { Repair } from "../../plugins/manifest.ts";

/** The part of a host-drift finding the runner reads: every finding type of `host:check` has these. */
export type RepairableFinding = Readonly<{ unit: string; problem: string; repair?: Repair }>;

/** Whether a repair run only says what it would run (`--dry-run`), and runs nothing. */
export type DryRunOption = { dryRun: boolean };
