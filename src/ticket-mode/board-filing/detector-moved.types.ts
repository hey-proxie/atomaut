import type { Connection } from "../remote-access/connections.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { ForwardAnswer } from "../remote-access/remote-proxy.ts";

/** What a test changes of its board: the connections, what the owning board answers, the holds, the daily cap, and whether the board is full. */
export type Options = Readonly<{ connections?: readonly Connection[]; answer?: () => Promise<ForwardAnswer>; holds?: Queue["repoHolds"]; dailyCap?: number; full?: boolean }>;

/** The body of a filing request: its title, its description, and who it is for. */
export type FiledBody = { title: string; description: string; who: string };
