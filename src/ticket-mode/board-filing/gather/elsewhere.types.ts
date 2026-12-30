import type { Connection } from "../../remote-access/connections.ts";
import type { ForwardAnswer, ForwardRequest } from "../../remote-access/remote-proxy.ts";

/** A filing as the owning board is sent it, as far as a test reads it. */
export type Sent = Readonly<{ title: string; description: string; foundBy?: string[] }>;

/** What a test changes of its board: the connections it has and what the owning board answers. */
export type Options = Readonly<{ connections?: readonly Connection[]; answer?: (request: ForwardRequest) => Promise<ForwardAnswer> }>;
