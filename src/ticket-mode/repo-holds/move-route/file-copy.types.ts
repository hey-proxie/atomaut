import type { Ticket } from "../../../plugins/contracts/tracker-records.types.ts";
import type { Entry } from "../../queue/queue-entries-and-outcomes.ts";
import type { ConnectionsRead } from "../../remote-access/connections.types.ts";
import type { ElsewhereFiling } from "../owning-board.types.ts";
import type { Elsewhere } from "../repository-owner.types.ts";

/** Why nothing was filed, and the status it is answered with. */
export type Refused = Readonly<{ status: number; error: string }>;

/** What the run and the tracker say of a ticket's repository: its run, its text and the connections. */
export type Told = Readonly<{ entry: Entry | undefined; ticket: Ticket; read: ConnectionsRead }>;

/** What is sent to the owning board: the repository, the ticket as the tracker holds it, and the connection that names that board. */
export type Copy = Readonly<{ target: Elsewhere; ticket: Ticket; board: string }>;

/** The repository the owning board is asked about, and the ticket it is filed as. */
export type OwnerSend = Readonly<{ movedTo: string; filing: ElsewhereFiling }>;
