import type { OwedRun, OwedRuns } from "./owed-runs.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";

/** What the board reads a restart from: this boot's id, and when herdr's service last started on it. Either is null where it cannot be read (no `/proc`, launchd, a hand-run herdr). */
export type RestartReads = Readonly<{ bootId: () => string | null | Promise<string | null>; herdrStart: () => string | null | Promise<string | null> }>;

/** What `restarts.json` holds. */
export type RestartRecord = Readonly<{ bootId: string | null; herdrStartedAt: string | null; owed?: OwedRuns; reviewers?: OwedRun }>;

/** What recording a restart needs: the pool and the boot and herdr values read in one pass. */
export type RestartRequest = { ctx: PoolContext; bootId: string | null; herdrStartedAt: string | null };

/** The boot id and herdr start time read in one pass. */
export type RestartValues = { bootId: string | null; herdrStartedAt: string | null };
