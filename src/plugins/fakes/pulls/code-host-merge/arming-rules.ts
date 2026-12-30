/** The code host's pure rules of arming: armed or not and why, a queue ejection, open blockers and what is settled. */

import type { QueueTimelineNode } from "../../../contracts/code-host-rows/answer-shapes.types.ts";
import type { ArmedNode } from "../../../contracts/code-host-rows/record-shapes.types.ts";
import type { PullTimeline, RowWithBlockers } from "../code-host-merge.types.ts";

/** Whether `value`, a field of the API's answer, is there: GraphQL answers `null` for an absent object, and a hand-made node may leave the field out. */
const isSet = (value: unknown): boolean => value !== undefined && value !== null;

/**
 * This is the code host's own rule, written again here and held to it by the contract suite, since core may not import the plugin that holds the original.
 * @param node the pull request's node, as the arming rule reads it
 */
export const armedReason = (node: ArmedNode | null): string | null => {
  if (!armedFromApi(node)) return null;
  if (node?.merged === true) return "it is already merged";
  if (isSet(node?.mergeQueueEntry)) return "it is already queued to merge";
  return "auto-merge is already enabled on it";
};

/**
 * This is the code host's own rule, written again here and held to it by the contract suite, since core may not import the plugin that holds the original.
 * @param node the pull request's node, as the API answers it
 */
export function armedFromApi(node: ArmedNode | null): boolean {
  return (node?.merged === true || isSet(node?.autoMergeRequest) || isSet(node?.mergeQueueEntry));
}

const QUEUE_EVENTS = new Set(["AddedToMergeQueueEvent", "RemovedFromMergeQueueEvent"]);

/**
 * This is the code host's own rule, written again here and held to it by the contract suite, since core may not import the plugin that holds the original.
 * @param pr the pull request's timeline and hold events, or null
 */
export const queueEjectionOf = (pr: PullTimeline | null) => {
  const nodes = pr?.timelineItems?.nodes;
  if (!Array.isArray(nodes)) return null;
  const events = pr?.holdEvents?.nodes;
  const ejection = ejectionIn(pr, nodes);
  return Array.isArray(events) && typeof pr?.headRefOid === "string" ? { ...ejection, holdEvents: { head: pr.headRefOid, events } } : ejection;
};

const ejectionIn = (pr: PullTimeline | null, nodes: QueueTimelineNode[]) => {
  const notEjected = { ejected: false, removedAt: null };
  if (isSet(pr?.mergeQueueEntry)) return notEjected;
  const lastQueueAt = nodes.map((n) => QUEUE_EVENTS.has(n?.__typename)).lastIndexOf(true);
  const last = nodes[lastQueueAt];
  if (last?.__typename !== "RemovedFromMergeQueueEvent" || last.reason !== "failed_checks") return notEjected;
  return lastQueueAt < nodes.length - 1 ? notEjected : { ejected: true, removedAt: String(last.createdAt ?? "") || null };
};

/**
 * This is the code host's own rule, written again here and held to it by the contract suite, since core may not import the plugin that holds the original.
 * @param row the row, with the rows that block it
 */
export const openBlockersOf = (row: RowWithBlockers | null): number[] | null => {
  const nodes = row?.blockedBy?.nodes;
  if (!Array.isArray(nodes)) return null;
  const open = nodes.filter((node) => String(node?.state ?? "OPEN").toUpperCase() === "OPEN").map((node) => Number(node?.number));
  const total = row?.blockedBy?.totalCount;
  if (typeof total === "number" && open.length === 0 && total > nodes.length) return null;
  return open;
};

/**
 * This is the code host's own rule, written again here and held to it by the contract suite, since core may not import the plugin that holds the original.
 * @param state the pull request's or row's state, or null
 */
export const settledReason = (state: string | null): string | null => (state === "MERGED" || state === "CLOSED" ? `it is already ${state.toLowerCase()}` : null);
