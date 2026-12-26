import type { Failure } from "../../test/fixtures.types.ts";
import type { RunFields } from "../../test/run-detail/run-detail-stand.types.ts";
/** The queue a test changes between reads: the runs it lists, and the failure it answers with, if any. */
export type FakeQueueState = { fails: Failure | undefined; runs: readonly RunFields[] };

/** Answers a request for a path with a response, or null to let the stand answer it. */
export type PathAnswer = (path: string) => Promise<Response> | null;

/** A failed read of the run: its status and the error it says. */
export type FailedRead = { status: number; error: string };

/** A check run with the fake clock in place. */
export type ClockCheck = () => Promise<void>;
