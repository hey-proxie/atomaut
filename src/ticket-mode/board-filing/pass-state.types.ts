import type { TicketSource } from "../../plugins/contracts/tracker.types.ts";
import type { Offering } from "../../plugins/has-features.types.ts";
import type { BoardSignal } from "../board-signals/store.ts";
import type { PoolContext } from "../pool/pool-context.types.ts";
import type { HeldEntry } from "./held/held.types.ts";
import type { FilingLedger } from "./ledger.types.ts";

/** A board whose tracker can file and search, which is what a pass needs. */
export type FilingContext = PoolContext & Readonly<{ source: Offering<TicketSource, "createTicket" | "search"> }>;

/** Where a line of the pass is said: the board's log unless a test replaces it. */
export type Say = (line: string) => void;

/** One thing a pass holds: its signal, and its entry in the held filings. */
export type Hold = Readonly<{ signal: BoardSignal; entry: HeldEntry }>;

/** A filing as it is held: its id, title, run, severity and since when, and the words that say why. */
export type Holding = Pick<HeldEntry, "id" | "title" | "runKey" | "severity" | "since" | "place"> & Readonly<{ reason: string }>;

/** A change to the ledger: the new ledger, made from the one it is given. */
export type LedgerChange = (ledger: FilingLedger) => FilingLedger;
