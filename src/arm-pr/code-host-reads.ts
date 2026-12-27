import { delegates } from "../plugins/rows.ts";

export const reads = delegates("openBlockersOf", "openBlockersOfRow", "labelsOfRow", "readPullComments", "commentOnPull", "addLabelsToPull", "readPullForArming", "pullStateOf", "armedReasonOf", "armMergeOf",
  "trunkRunsPage", "readQueueSeat", "jumpToFront", "dequeueByHandCommand", "graphqlPoolOf", "settledReason");
