import { delegates } from "../plugins/rows.ts";
export type { QueueEntry } from "../plugins/contracts/code-host-rows/record-shapes.types.ts";

export const { queueEntriesOf, mergeGroupRunCountOf, dequeuePullRequestOf } = delegates("queueEntriesOf", "mergeGroupRunCountOf", "dequeuePullRequestOf");
