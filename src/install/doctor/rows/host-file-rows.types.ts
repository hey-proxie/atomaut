import type { TicketSettings } from "../../../ticket-mode/settings/index.types.ts";
import type { Check } from "./check-row.types.ts";

/** What a host file reads as for the doctor's rows: its check, the settings it read to, and whether it has the ticket-only shape. */
export type HostReading = { check: Check; settings: TicketSettings | null; noProject: boolean };

/** How the old keys' repair runs: a dry run says what it would move and writes nothing. */
export type AliasMoveRun = { dryRun: boolean };

/** The options a host file's old keys are moved with: a dry run, and the time the backup is named with. */
export type HostFixOptions = { dryRun: boolean; now: Date };

/** What moving a host file's old keys printed: the lines to show, and whether the run was refused. */
export type HostFixReport = { lines: string[]; refused: boolean };

/** A host file whose old keys the planner could not move, with the reason it threw. */
export type UnplannedHostFix = { kind: "unplanned"; reason: string };
