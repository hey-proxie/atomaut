import type { CheckRunner } from "../after-merge/capability.types.ts";
import type { CheckRecord, ChecksFile } from "../after-merge/checks.ts";
import type { EvidenceSettings } from "../after-merge/evidence-places.types.ts";
import type { VerifyOutcome } from "../after-merge/verify.types.ts";
import type { QueueAfter } from "../queue/queue-after-writing.types.ts";
import type { RunEvent } from "../queue/run-log.types.ts";
import type { TicketSettings } from "../settings/index.types.ts";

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

/** A verdict that leaves its check open, and the time it is recorded at. */
export type OpenVerdict = Readonly<{ id: string; verdict: Extract<VerifyOutcome, { kind: "cannot-run-here" | "read-again" | "needs-work" }>; now: number; runnersFor: (capability: string) => readonly CheckRunner[] }>;

/** What the checks are scheduled by: whether a change is installed, the time, and the runners parked checks are routed to. */
export type Scheduling = Readonly<{ isInstalled: InstalledTest; now: number; runners: readonly CheckRunner[] }>;

/** A new-ticket request the board queues for itself, with the ticket writer the machine names for it. */
export type BoardRequest = Readonly<{ id: string; writer: NonNullable<TicketSettings["writer"]>; requestOf: RequestOf; queueAfter?: QueueAfter }>;

/** What a verifier run's brief is written from, besides its check. */
export type VerifyBrief = Readonly<{ directory: string; settings: EvidenceSettings }>;
