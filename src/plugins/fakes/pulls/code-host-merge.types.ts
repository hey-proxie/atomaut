import type { CodeHostRows } from "../../contracts/code-host-rows.types.ts";
import type { ArmedNode } from "../../contracts/code-host-rows/record-shapes.types.ts";

/** The fields of a pull request's timeline and hold events that the queue's ejection reads. */
export type PullTimeline = { mergeQueueEntry?: unknown; timelineItems?: { nodes?: unknown }; headRefOid?: unknown; holdEvents?: { nodes?: unknown } };

/** A row as the open-blockers reading takes it: the rows that block it, and how many there are in all. */
export type RowWithBlockers = { blockedBy?: { nodes?: unknown; totalCount?: unknown } };

/** The operations of arming a pull request, over the world. */
export type ArmingOperations = Pick<CodeHostRows, "ownRun" | "armedQueryArgs" | "armedFromApi" | "armedReason" | "armedNodeOf" | "armedReasonOf" | "ejectionQueryArgs" | "queueEjectionOf" | "readQueueEjection"
  | "openBlockersOf" | "openBlockersOfRow" | "labelsOfRow" | "readPullComments" | "commentOnPull" | "addLabelsToPull" | "readPullForArming" | "pullStateOf" | "armPullAuto" | "settledReason" | "armMergeOf"
  | "trunkRunsPage" | "readQueueSeat" | "jumpToFront" | "dequeueByHandCommand" | "graphqlPoolOf">;

/** The operations of the sweep over open pull requests, over the world. */
export type SweepOperations = Pick<CodeHostRows, "openPullRequestsQueryArgs" | "readOpenPullNodes" | "isMergedPull" | "isArmedPull" | "readSweepFacts" | "isCrossRepositoryPull" | "readOutsideArmListed">;

/** The operations of the merge guard, over the world. */
export type GuardOperations = Pick<CodeHostRows, "requiredContextsOf" | "checkRunsOfCommit" | "mainTipDateOf" | "behindByOf" | "closingIssuesOf" | "recentClosesPrsOf" | "pullForGuard" | "pullForCiGate" | "pullOutcomeOf"
  | "openPullsOfBranch">;

/** The operations of the merge queue's dispatcher, over the world. */
export type DispatcherOperations = Pick<CodeHostRows, "openPullsForQueue" | "mergeQueuedPull" | "compareWithMain" | "deleteBranchOf">;

/** The answer for an arm that found nothing left to arm: it did not arm, and the reason it has nothing left. */
export type NothingLeftToArm = { armed: false; reason: string };

/** The armed rule's node for a pull request of the world, with its number and whether it is a draft. */
export type ArmedPullNode = NonNullable<ArmedNode> & { number: number; isDraft: boolean };

/** How the state of a pull request is spelled for a caller: GraphQL's `OPEN`, or the REST pull's `open`. */
export type StateSpelling = (state: string) => string;
