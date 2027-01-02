import type { QueueRemoval } from "../../plugins/contracts/code-host.ts";
import type { FailedTest, QueueHead } from "../board-view/queue-head.types.ts";

/** A held pull request whose removals are to be read: its address, its counted removals and the record of the head. */
export type HeldRead = Readonly<{ url: string; removals: readonly QueueRemoval[]; record: QueueHead }>;

/** The failed tests read of a run or a job, and whether everything of it could be read. */
export type JobRead = Readonly<{ tests: readonly FailedTest[]; isWhole: boolean }>;

/** What is read so far: the tests, the time of the newest removal up to which every read answered, and whether all did. */
export type Reading = JobRead & Readonly<{ testsTo: number }>;

/** What was read of the removal made `at`. */
export type RemovalTests = Readonly<{ at: number; read: JobRead }>;
