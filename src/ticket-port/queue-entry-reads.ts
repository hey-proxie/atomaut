import { delegates } from "../plugins/rows.ts";
export type { QueueEntry } from "../plugins/contracts/code-host-rows.ts";

export const { queueEntriesOf, mergeGroupRunCountOf, dequeuePullRequestOf } = delegates("queueEntriesOf", "mergeGroupRunCountOf", "dequeuePullRequestOf");
