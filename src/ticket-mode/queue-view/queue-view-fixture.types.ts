// @ts-check
import type { PluginsSeam } from "../plugin-settings/plugins-api.types.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { createBoard } from "../server.ts";
/** A call made before the tickets are read, which waits for what it needs. */
export type BeforeTickets = () => Promise<unknown>;

/** A ticket's status as a fixture gives it: the status and its type. */
export type TicketState = Readonly<{ status: string; statusType: string }>;


/** What serving a board takes: its queue, what its tracker waits for each time before it lists the tickets, and the plugins' seam. */
export type ServeOptions = Readonly<{ queue: Queue; beforeTickets?: BeforeTickets; tickets?: number; plugins?: PluginsSeam }>;

/** The board's instance on a Unix socket, as an SSH tunnel's far end is: its socket, the `Host` it answers to, its key, and `close`. */
export type Served = Readonly<{ board: ReturnType<typeof createBoard>; socket: string; host: string; key: string; dir: string; close: () => Promise<void> }>;
