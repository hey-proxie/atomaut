import type { ConnectionsRead } from "../remote-access/connections.types.ts";
import type { Queue } from "../queue/queue-entries-and-outcomes.ts";
import type { OriginReader } from "../reviewer-port/reviewer-port.types.ts";
import type { TicketSettings } from "../settings/index.types.ts";

/** A repository another board owns: what this board calls it, and the `owner/name` to find its board by. The two differ when it moved. */
export type Elsewhere = Readonly<{ repo: string; movedTo: string }>;

/** Whose a repository is: another board's, this board's, or nobody this board knows of. */
export type RepositoryOwner = Readonly<{ kind: "elsewhere"; target: Elsewhere }> | Readonly<{ kind: "own" }> | Readonly<{ kind: "unknown" }>;

/** What says whose a repository is: the holds and the record of moves, the connections file as read, and this board's clones with their origins. */
export type Ownership = Readonly<{ queue: Pick<Queue, "repoHolds" | "repoMoves">; read: ConnectionsRead; clones: TicketSettings["clones"]; origins: OriginReader }>;
