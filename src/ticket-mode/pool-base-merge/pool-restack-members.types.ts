// @ts-check

import type { FoundMember } from "./pool-found-stack.types.ts";
import type { StackBaseRecord } from "../board-view/view-types-and-filters.ts";

/** The bases and found members a restack takes its members from. */
export type RestackMembersInput = { bases: Readonly<Record<string, string>>; found: readonly FoundMember[] };

/** A recorded stack and the bases it has notes for. */
export type RecordedMembersInput = { stack: StackBaseRecord; bases: Readonly<Record<string, string>> };

/** A recorded stack whose blocker is not on the queue or has no pull request to stack on. */
export type NothingBelowInput = { stack: StackBaseRecord; blockerListed: boolean };
