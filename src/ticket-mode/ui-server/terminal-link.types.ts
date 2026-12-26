import type { Connections } from "../remote-access/connections.ts";
import type { Forward } from "../remote-access/remote-proxy.types.ts";

/** The lookup of a worker link's run: the connections, the transport, and the connection and link it is for. */
export type TerminalLookup = Readonly<{ connections: Connections; forward: Forward | undefined; name: string; link: string }>;
