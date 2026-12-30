import type { CheckRecord } from "../after-merge/checks.ts";
import type { CheckRunner } from "../after-merge/verify/capability.types.ts";
import type { EvidenceSettings } from "../after-merge/verify/evidence-places.types.ts";
import type { RunEvent } from "../queue/run-log.types.ts";

/** Says whether a check's change is installed on this host. */
export type InstalledTest = (check: CheckRecord) => boolean;

/** A check run ready to be queued: the listing of the oldest check it carries, and what queues it. */
export type ReadyRun = Readonly<{ listedAt: number; queue: () => void }>;

/** The options of the fake world the check-run tests build: whether the host names a ticket writer, and the run-log events of each pull request by check key. */
export type WorldOptions = { writer?: boolean; merged?: Record<string, readonly RunEvent[]> };

/** What the checks are scheduled by: whether a change is installed, the time, and the runners parked checks are routed to. */
export type Scheduling = Readonly<{ isInstalled: InstalledTest; now: number; runners: readonly CheckRunner[] }>;

/** What a verifier run's brief is written from, besides its check. */
export type VerifyBrief = Readonly<{ directory: string; settings: EvidenceSettings }>;
