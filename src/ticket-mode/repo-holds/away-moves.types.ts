import type { NamingPull } from "../../plugins/contracts/code-host/pull-reads.types.ts";
import type { Entry } from "../queue/queue-entries-and-outcomes.ts";
import type { Connection } from "../remote-access/connections.ts";
import type { Unpushable } from "./access-verdict.types.ts";

/** A run to move: one an earlier pass filed and did not close, or one to file now. */
export type AwayRun = Readonly<{ begunFor: string }> | Readonly<{ name: string; held: readonly Unpushable[] }>;

/** What the move answers. */
export type MoveAnswer = Readonly<{ error?: string; failed?: string; filed?: Readonly<{ key: string; board: string }> }>;

/** What the move answers, with the status the board answered with. */
export type ReportedAnswer = MoveAnswer & Readonly<{ status: number }>;

/** A queued run to move: its ticket's key, and the repository it is moved for. */
export type MoveTarget = Readonly<{ key: string; name: string }>;

/** What a test of the board changes: the queued run, the connections, the code host's pulls, and whether it answers. */
export type BoardOptions = Readonly<{ entry?: Partial<Entry>; connections?: readonly Connection[]; pulls?: readonly NamingPull[]; unlisted?: boolean; unanswered?: boolean; status?: number; checked?: boolean; archived?: boolean }>;

/** Changes the queued entries a test's board is given. */
export type EntriesChange = (entries: readonly Entry[]) => Entry[];
