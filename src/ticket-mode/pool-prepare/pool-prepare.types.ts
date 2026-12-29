import type { TrackerWriting } from "../../plugins/contracts/tracker-records.types.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { DenyRule } from "../settings/index.types.ts";
import type { TicketRead } from "../ticket-source/ticket-read.types.ts";
import type { BatchTicket } from "../worker-files/plan-brief.types.ts";
import type { gatherRun } from "./pool-prepare.ts";

/** A run as the pool prepares it: its folder, its run folder and the session it resumes, if any. */
export type PreparedRun = { folder: string; dir: string; resume?: string };

/** The folder of a run, and the run folder inside it. */
export type RunFolders = { folder: string; dir: string };

/** A description's change, from one text to the next. */
export type DescriptionChange = Readonly<{ from: string; to: string }>;

/** The gathered facts of a run, as the pool reads them to write its brief. */
export type GatheredRun = Awaited<ReturnType<typeof gatherRun>>;

/** What the planner's round of one ticket is given: the pool, the run, and the planner that runs it. */
export type PlannerRoundGiven = Readonly<{ context: PoolContext; entry: Entry; run: GatheredRun; planner: NonNullable<PoolContext["settings"]["planner"]> }>;

/** A ticket of a batch, with what its brief was written against. */
export type ReadBatchTicket = BatchTicket & Readonly<{ read: TicketRead }>;

/** What the planner's round of a batch is given: the pool, the members and tickets of the batch, its folder and its planner. */
export type BatchBriefGiven = Readonly<{ context: PoolContext; members: readonly Entry[]; tickets: ReadBatchTicket[]; dir: string; planner: NonNullable<PoolContext["settings"]["planner"]> }>;

/** What writing the files of a board run is given: the commands it may run, the directories it may read, its model and its tracker writer. */
export type BoardRunFilesGiven = Readonly<{
  deny: readonly DenyRule[]; readDirs: readonly string[]; model: string; writer?: Pick<TrackerWriting, "createTool">;
}>;
