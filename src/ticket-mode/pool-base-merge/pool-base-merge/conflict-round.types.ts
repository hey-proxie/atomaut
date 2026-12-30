// @ts-check
import type { ConflictOn } from "../../queue/queue-conflict-rounds.types.ts";
import type { PullRequest } from "../../queue/queue-entries-and-outcomes.ts";

/** The feedback and conflict a kept pull request's round is queued with. */
export type KeptRoundInput = { pulls: readonly PullRequest[]; feedback: string; now: number; on: ConflictOn };
