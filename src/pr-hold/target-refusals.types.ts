import type { RawWaitRow } from "../holds/wait-condition.types.ts";
import type { PullRequestRef } from "../pulls/pr-state/pr-hold-state.ts";
import type { HeldPr, RowTarget } from "./host-reads.types.ts";

/** A target row with the key its refusals name it by. */
export type TargetWithKey = RowTarget & { key: string };

/** The facts a cycle check reads of the target: its row, and the open pull requests that close it. */
export type CycleFacts = { row: RawWaitRow; openPullRequests: PullRequestRef[] };

/** What a hold's cycle refusal is given: the held pull request, its `--until` condition, its target, and the target's facts. */
export type CycleRefusal = { pr: HeldPr; until: string | null; target: TargetWithKey; facts: CycleFacts };
