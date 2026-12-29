// @ts-check
/** The fake code host's chairman's watch and answers: what it holds, and its operations over the world. The rows' and pulls' operations and the REST documents are modules in `code-host-messaging/`. */
import type { FakeRowPull, FakeRowsWorld } from "../code-host-rows-world/index.types.ts";
import type { FakeMessaging, MessagingOperations } from "./code-host-messaging.types.ts";
import { pullOperations } from "./code-host-messaging/pull-operations.ts";
import { rowOperations } from "./code-host-messaging/row-operations.ts";

export const emptyMessaging = (): FakeMessaging => ({ rest: new Map(), runs: new Map(), latestReleases: new Map(), reviewDecisions: new Map(), commenterAssociation: "MEMBER" });

/**
 * The chairman's watch and answers' operations over the world a test seeds. A refused read or write is the world's `failures`, which `createFakeRows` applies to every operation by its name.
 * @param world the fake's world, which the operations read and write
 */
export function messagingOperations(world: FakeRowsWorld): MessagingOperations {
  return {
    ...rowOperations(world),
    ...pullOperations(world),
  };
}

/**
 * An open pull request with nothing on it, against `main`, created at `2026-10-01T00:00:00Z`; `over` sets what a test is about (a merge: `merged: true, mergedAt`; the checks: `rollup`; a review: `reviewDecision`).
 * @param number the pull request's number
 * @param over what a test is about, as the pull request's fields
 */
export const fakeRowPull = (number: number, over: Partial<FakeRowPull> = {}): FakeRowPull => ({ number, body: "", headRefName: `agent/pull-${number}`, labels: [], isDraft: false, armed: false, merged: false, mergedAt: null,
  createdAt: "2026-10-01T00:00:00Z", comments: [], ...over });
