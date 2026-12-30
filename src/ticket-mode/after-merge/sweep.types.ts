// @ts-check
import type { BranchCiRun, CodeHost } from "../../plugins/contracts/code-host.ts";
import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import type { Offering } from "../../plugins/has-features.types.ts";
import type { PoolContext } from "../pool/pool-context.ts";
import type { CheckRecord } from "./check-record.types.ts";
import type { Merge } from "./due/installed.types.ts";
import type { ReleaseMemory } from "./due/release-reading.types.ts";
import type { EventFacts } from "./due/wait-event.types.ts";
import type { KeptSettles } from "./observe/stack-settles-read.types.ts";
import type { DoctorLine, Sighting } from "./observe/watch-model.types.ts";

/** A board whose tracker can post a comment. */
export type CommentingContext = PoolContext & Readonly<{ source: Offering<TicketSource, "comment"> }>;

/** A completed run as the sweep read it once: its workflow's name, and the sighting of it when it failed. */
export type ReadRun = Readonly<{ name: string; failure: Sighting | null }>;

/** One read of this host's doctor: when it began, and its lines, null when it could not run. */
export type DoctorRead = Readonly<{ at: number; lines: readonly DoctorLine[] | null }>;

/** What the sweep last read of this host's doctor, and the completed runs it has read. */
export type SweepMemory = { doctor: DoctorRead | null; runs: Map<string, ReadRun>; branches: Map<string, { at: number; runs: readonly BranchCiRun[] }>; stacks: Map<string, KeptSettles>; releases: ReleaseMemory };

/** Whether a check's change is in the release this board runs. */
export type Installed = (check: CheckRecord) => boolean;

/** A workflow of a repository the sweep reads the failed runs of, for a `ci-history` watch. */
export type CiWatch = { context: PoolContext; repository: string; workflow: string; branch: string | undefined };

/** The one completed run the sweep reads, with the host it reads it from and the runs it has read already. */
export type RememberCiRunRequest = { codeHost: Pick<CodeHost, "readCiRun">; repository: string; run: BranchCiRun; branch: string | undefined; known: Map<string, ReadRun> };

/** What one sweep read before it judges a check: whether a check's change is installed, and the events the postponed checks wait for. */
export type SweepReadings = Readonly<{ isChangeInstalled: Installed; events: EventFacts }>;

/** The checks that wait for their change to be installed, and the merges a check waits to see released. */
export type ReleaseWaits = Readonly<{ waiting: readonly CheckRecord[]; awaited: readonly Merge[] }>;
