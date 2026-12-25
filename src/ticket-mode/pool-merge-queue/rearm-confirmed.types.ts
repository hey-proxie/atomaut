// @ts-check
import type { PullFeedback, QueueRemoval } from "../../plugins/contracts/code-host.ts";
import type { QueueHead } from "../board-view/queue-head.types.ts";
import type { world } from "./merge-queue-fixture.ts";

/** The fake world a confirmed rearm is tested in. */
export type World = ReturnType<typeof world>;

/** A pull request whose rerun passed, with the records its first watch left. */
export type RerunPassedRun = { run: World; heads: Readonly<Record<string, QueueHead>> };

/** The removals a fake pull request reads as queued, and the feedback fields that differ from an armed-off pull request. */
export type OutAtOptions = { removals?: QueueRemoval[] } & Partial<PullFeedback>;
