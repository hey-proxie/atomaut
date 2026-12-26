import type { CheckRecord, ChecksFile } from "../after-merge/checks.ts";
import type { RunEvent } from "../queue/run-log.types.ts";

/** Says whether a check's change is installed on this host. */
export type InstalledTest = (check: CheckRecord) => boolean;

/** A check run ready to be queued: the listing of the oldest check it carries, and what queues it. */
export type ReadyRun = Readonly<{ listedAt: number; queue: () => void }>;

/** The checks file and the check it closes, with how its verifier run ended and the time now. */
export type CloseResult = { file: ChecksFile; check: CheckRecord; why: string; now: number };

/** A capability a check could not run for, and the checks parked on it. */
export type CapabilityRequest = { capability: string; checks: CheckRecord[] };

/** Builds the request a run is queued with, once the board is updated. */
export type RequestOf = () => string;

/** The options of the fake world the check-run tests build: whether the host names a ticket writer, and the run-log events of each pull request by check key. */
export type WorldOptions = { writer?: boolean; merged?: Record<string, readonly RunEvent[]> };
