import type { Connection } from "../remote-access/connections.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { ForwardAnswer, ForwardRequest } from "../remote-access/remote-proxy.ts";

/** What a test changes of its board: the connections it has, what the owning board answers, the run's repositories, the holds and the daily cap. */
export type Options = Readonly<{ connections?: readonly Connection[]; answer?: (request: ForwardRequest) => Promise<ForwardAnswer>; repos?: readonly string[]; holds?: Queue["repoHolds"]; dailyCap?: number }>;
