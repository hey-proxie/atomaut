import type { PoolContext } from "../../pool/pool-context.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";

/** A run to open: the pool, its entry, the folder and directory it opens in, the session it resumes, and the runs it is opened with. */
export type OpenRun = Readonly<{ ctx: PoolContext; entry: Entry; folder: string; dir: string; resume?: string; members?: readonly Entry[] }>;

/** Where a run's workspace opens and what Claude starts with: its folder, its directory, the session it resumes, and the first prompt when it is not the run's own. */
export type RunStartOptions = Readonly<{ folder: string; dir: string; resume?: string; first?: string }>;
