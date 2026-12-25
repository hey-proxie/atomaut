// @ts-check

import type { FakePull } from "../../plugins/fakes/code-host.ts";
import type { PullFeedback } from "../../plugins/contracts/code-host.ts";
import type { RunEvent } from "../queue/run-log.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";

/** An open pull request and what the board read of it. */
export type OpenPull = Readonly<{ url: string; read: PullFeedback }>;

/** The cancelled runs to rerun, and the head they block. */
export type CancelledPlan = Readonly<{ runs: readonly string[]; head: string }>;

/** A `cancelled-rerun` event of the log. */
export type RerunEvent = Extract<RunEvent, { kind: "cancelled-rerun" }>;

/** A pull request's address and the head read of it. */
export type PullHead = { url: string; head: string };

/** A pull request, its run's key, and the cancelled runs to rerun on it. */
export type PlannedRerun = { key: string; pull: OpenPull; plan: CancelledPlan };

/** The code host, and the runs and head the in-progress check reads. */
export type RunsInProgressInput = { codeHost: PoolContext["codeHost"]; runsInProgress: NonNullable<PoolContext["codeHost"]["runsInProgress"]>; runs: readonly string[]; head: string };

/** What the world of a cancelled-gate test is built with. */
export type CancelledWorldOptions = { feedback?: FakePull["feedback"]; rerunnable?: boolean };

/** A world's rerun runs, when a test sets them. */
export type RerunRunsOverride = { rerunRuns?: unknown };

/** A step of a test that settles before the next one. */
export type AsyncStep = () => Promise<void>;

/** A world's runs in progress, when a test sets them. */
export type RunsInProgressOverride = { runsInProgress?: unknown };
