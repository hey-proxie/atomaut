import type { BoardClient } from "../../mcp/board/board-client.types.ts";
import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import type { OperatorItem } from "./index.types.ts";

/** What `filedUnqueued` reads: the board, the state directory the filing ledger is in, the keys already on the board and the ones a person removed, the tracker's blockers, the clock and the memory of the keys it did not find open or found blocked. */
export type FiledReads = Readonly<{ board: BoardClient; tracker: Pick<TicketSource, "blockers">; stateDir: string; onBoard: ReadonlySet<string>; removed: ReadonlySet<string>; now: number; leftAlone: Map<string, number>; readMs?: number }>;

/** A ticket the filing ledger records as filed. */
export type Filing = Readonly<{ key: string; filedAt: number }>;

/** A read that failed, with one sentence saying why. */
export type Failure = Readonly<{ failure: string }>;

/** The filings the ledger records within the window, or the failure that says why the ledger could not be read. */
export type RecentFilings = Readonly<{ filings: Filing[] }> | Failure;

/** A ticket the tracker's search finds open: its title. */
export type OpenTicket = Readonly<{ title: string }>;

/** What the tracker's search said about one key: the ticket, when it is open, or the failure. */
export type OpenTicketRead = Readonly<{ open: OpenTicket | null }> | Failure;

/** The clock, the board's keys and the removed keys that decide which filings may be queued. */
export type FilingWindow = Readonly<{ now: number; onBoard: ReadonlySet<string>; removed: ReadonlySet<string> }>;

/** What `filedUnqueued` found: the items, and, for each read that failed, one sentence saying so: a failed read is never read as "none filed". */
export type Filed = Readonly<{ items: OperatorItem[]; failures: string[] }>;

/** The `filed-unqueued` item of one ticket, which always names it. */
export type FiledItem = OperatorItem & Readonly<{ key: string }>;

/** What checking one filing came to: its item, or why it could not be checked. Neither when the tracker does not find it open. */
export type Checked = Readonly<{ item?: FiledItem; failure?: string }>;

/** The title of an open ticket. */
export type OpenTitle = { title: string };
