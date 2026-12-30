// @ts-check
import type { PullRequest } from "../../queue/queue-entries-and-outcomes.ts";
import type { ConflictOn } from "../../queue/rounds/queue-conflict-rounds.types.ts";

/** The feedback and conflict a kept pull request's round is queued with. */
export type KeptRoundInput = { pulls: readonly PullRequest[]; feedback: string; now: number; on: ConflictOn };
