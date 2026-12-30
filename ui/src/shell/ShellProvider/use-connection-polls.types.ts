import type { Client } from "../../api/client.ts";
import type { ViewConnection } from "../../api/types.ts";
import type { useConnectionPolls } from "./use-connection-polls.ts";

export type Polls = ReturnType<typeof useConnectionPolls>;

/** Checks every read that has not answered now, and starts its backoff over. */
export type CheckNow = () => void;

/** The inputs of the connection's polls: the client, the instance and the reload a test may give. */
export type ConnectionPollsInputs = Readonly<{ client: Client; connection: ViewConnection | null; reload?: () => void }>;
