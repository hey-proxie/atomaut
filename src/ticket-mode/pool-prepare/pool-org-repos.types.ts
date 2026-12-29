// @ts-check
import type { HostRepository } from "../../plugins/contracts/code-host/repository-picking.types.ts";
import type { logOf } from "../queue/run-log.ts";

/** The organisation's repositories as the clone sweep last read them, and when it read them. */
export type SweptOrganisation = Readonly<{ at: number; repositories: readonly HostRepository[] }>;

/** The clones a host file records, by key: the folder of each one. */
export type RecordedClones = { clones: Record<string, string> };

/** A run's log as a test reads it: a function that gives the board's events for it. */
export type RunLogOf = { log: () => ReturnType<typeof logOf> };

/** The `why` of a requeued event, as a test reads it from the run's log. */
export type RequeueReason = { why: string };

/** The owner a code host lists the repositories of, by its login. */
export type OwnerLogin = { login: string };

/** Whether a run is stopped while the organisation is listed for its wrong-repo move. */
export type StopTiming = { stopsIt: boolean };
