import type { PullFeedback } from "../../plugins/contracts/code-host.ts";
import type { FlakeCandidate, RerunRecord } from "../board-view/check-rerun-record.types.ts";
import type { CheckHead } from "../board-view/view-types-and-filters.ts";
import type { JobFailure } from "../check-failures/job-failure.types.ts";

/** A failing check with what its job's log says of it: its name, the lines to quote, the refusals, the infrastructure's reason, whether its log was read, and its details page. */
export type ReadCheck = Readonly<{ name: string; lines: readonly string[]; refusals: readonly string[]; infrastructure: string | null; readable: boolean; detailsUrl: string | null; failure?: JobFailure }>;

/** Why a red check was rerun: the code's own failure, a worker's reply, or the infrastructure. */
export type RerunReason = "code" | "reply" | "infrastructure";

/** What the machine reads of a pull request at a watch: the parts of the code host's feedback the check rules turn on. */
export type ChecksRead = Pick<PullFeedback, "head" | "failing" | "failures" | "failedAt" | "pendingRequired"> & Partial<Pick<PullFeedback, "state">>;

/** A watch's read of a pull request whose head is known. */
export type HeadedRead = ChecksRead & { head: string };

/** The red checks of a head once their logs are read: the code's own, the infrastructure's, and how many fail where the run's files are not. */
export type ReadReds = Readonly<{ own: readonly ReadCheck[]; infrastructure: readonly ReadCheck[]; outside: number }>;

/** A head's record after a rerun, with the rerun's own record. */
export type RerunningHead = CheckHead & { rerun: RerunRecord };

/** A head's record with the card's note for it. */
export type NotedHead = CheckHead & { note: string };

/** The options of recording a rerun: the head, the card's note, the reason, when it was decided, and the checks rerun. */
export type RerunRecordOptions = { head: string; note: string; kind: "code" | "reply"; at: number; checks: readonly ReadCheck[] };

/** The record the board holds for a pull request, the head and red checks read, the caller's clock, and the failure a record of them answers. */
export type RedsAtHead = { known: CheckHead | undefined; head: string; reds: ReadReds; now: number; answeredTo: number };

/** The checks that failed for an infrastructure reason at a head, and the failure a record of them answers. */
export type InfrastructureFailure = Readonly<{ head: string; checks: readonly ReadCheck[]; answeredTo: number }>;

/** A watch's read of a pull request; `busy` says a newer run of a failing check's workflow is going at the head. */
export type WatchEvent = Readonly<{ on: "watch"; read: ChecksRead; now: number; busy?: boolean }>;

/** The checks a worker's reply calls unrelated; `failedAt` is when the newest red check finished. */
export type UnrelatedReplyEvent = Readonly<{ on: "unrelated-reply"; head: string; checks: readonly ReadCheck[]; failedAt: number | null; now: number }>;

/** A rerun the code host refused, with its reason; `failedAt` is when the newest red check finished. */
export type RefusedEvent = Readonly<{ on: "refused"; head: string; rerun: RerunStep; why: string; failedAt: number | null; now: number }>;

/** What the board has found, fed to checkStep: a watch's read of the pull request; the logs of its red checks, once a step asked for them; the checks a worker's reply calls unrelated; or a rerun the code host refused, with its reason. */
export type CheckEvent =
  | WatchEvent
  | Readonly<{ on: "logs"; head: string; reds: ReadReds; failedAt: number | null; now: number }>
  | UnrelatedReplyEvent
  | RefusedEvent;

/** What the board does next, from checkStep: nothing, end, wait, record a pass, read replies or logs, rerun, round, name a person, or hold. */
export type CheckStep =
  | Readonly<{ do: "nothing" }>
  | Readonly<{ do: "end"; as: "merged" | "closed" }>
  | Readonly<{ do: "wait"; reason: string }>
  | Readonly<{ do: "record-pass"; record: RerunningHead; flakes: readonly FlakeCandidate[]; otherwise: CheckStep }>
  | Readonly<{ do: "read-replies" }>
  | Readonly<{ do: "read-logs"; reran: CheckHead | undefined }>
  | Readonly<{ do: "rerun"; for: RerunReason; checks: readonly ReadCheck[]; record: NotedHead; own: readonly ReadCheck[]; infrastructure: readonly ReadCheck[] }>
  | Readonly<{ do: "round"; own: readonly ReadCheck[]; infrastructure: readonly ReadCheck[]; record: CheckHead }>
  | Readonly<{ do: "name"; record: NotedHead }>
  | Readonly<{ do: "hold" }>;

/** A rerun step, as checkStep gives it. */
export type RerunStep = Extract<CheckStep, { do: "rerun" }>;
