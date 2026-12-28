import type { RowsRun } from "../../../../src/plugins/contracts/code-host-rows/record-shapes.types.ts";

/** A pull request node as the armed query returns it. */
export type ArmedNode = { merged?: boolean; autoMergeRequest?: unknown; mergeQueueEntry?: unknown } | null;

/** The pull request a query asks about: its number, and its repository as `owner/name`. */
export type ArmedQueryRequest = { number: string | number; repo: string };

/** The arguments of a read of one pull request's node in the armed query. */
export type ArmedNodeArguments = ArmedQueryRequest & { run: RowsRun };

/** The pull request's queue and timeline read, as the ejection query returns it. */
export type PullTimeline = { mergeQueueEntry?: unknown; timelineItems?: { nodes?: unknown }; headRefOid?: unknown; holdEvents?: { nodes?: unknown } };
