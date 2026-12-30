import type { PullMerge } from "../../../plugins/contracts/code-host/pull-reads.types.ts";
import type { Pull } from "../sweep.types.ts";

/** A pull request the host read as ended, to record: where, what it read, and the time of the record. */
export type Ended = Readonly<{ pull: Pull; read: PullMerge; at: number }>;
