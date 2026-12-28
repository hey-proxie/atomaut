import type { Priority } from "../../plugins/contracts/tracker-records.ts";
import type { RepositoryHold } from "../queue/queue-entries-and-outcomes.ts";
import type { Connection, Connections } from "../remote-access/connections.ts";
import type { ConnectionsRead } from "../remote-access/connections.types.ts";
import type { Forward } from "../remote-access/remote-proxy.types.ts";

/** A clone whose repository moved: its key, the hold that says so, and where it went. */
export type MovedRepository = Readonly<{ repo: string; hold: RepositoryHold; movedTo: string }>;

/** What another board is asked to file. */
export type ElsewhereFiling = Readonly<{ title: string; description: string; priority: Priority; who: string; unlessCovered?: true; foundBy?: readonly string[] }>;

/** A ticket filed on another board: its key and address there, and the connection that names that board. */
export type FiledElsewhere = Readonly<{ key: string; url: string; board: string }>;

/** A ticket of the owning board that already names the filing's title, so nothing was filed (HEY-218): its key and the connection that names that board. */
export type CoveredElsewhere = Readonly<{ key: string; board: string }>;

/** What a filing on the owning board came to: the ticket, the ticket that covers it, or why there is none. `unowned` says no connection names the repository, so nothing was sent; `unanswered` that it was sent and no answer came, so it may have been filed; `failed` that the board answered with a server error, which its own tracker's lost response also gives. */
export type OwnerAnswer = Readonly<{ filed: FiledElsewhere }> | Readonly<{ covered: CoveredElsewhere }> | Readonly<{ refused: string; unowned: boolean; unanswered?: true; failed?: true }>;

/** A filing that came to no ticket. */
export type NotFiled = Extract<OwnerAnswer, { refused: string }>;

/** How the owning board is found and reached: the connections file as read, what reaches each connection, and how a request is sent to it. */
export type OwningBoardDependencies = Readonly<{
  read: () => ConnectionsRead;
  connect: (connections: readonly Connection[]) => Pick<Connections, "reach" | "close">;
  forward: Forward;
}>;

/** This machine's instance: the port its server listens on, and the key file that holds its key. */
export type LocalInstance = Readonly<{ port: number; keyPath: string }>;

/** The connection that owns the repository, and how a request reaches it. */
export type Owner = Readonly<{ connections: Pick<Connections, "reach">; forward: Forward; owner: Connection }>;

/** What a test changes of the owning board it runs against: what reaching the connection does, and what sending does. */
export type OwningBoardBehaviour = Readonly<{ reach?: () => Promise<void>; forward: Forward }>;
