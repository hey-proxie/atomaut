import type { TicketSource } from "../../../plugins/contracts/tracker.types.ts";
import type { TicketSettings } from "../../settings/index.types.ts";
import type { TextReader } from "../local-review-record.types.ts";
import type { FileExists,TicketRegion } from "../pr-open-ticket.types.ts";

/** What a run's context is read from: its key and branch, the host settings, the tracker, its Region, the tree, and the file reads. */
export type ContextInputs = { key: string; branch: string; host: TicketSettings; tracker: TicketSource; region: TicketRegion; tree: string | null; exists: FileExists; read?: TextReader };

/** Where a run's place is: its key, branch, host settings, the tree, and its Region. */
export type TicketPlaceInputs = { key: string; branch: string; host: TicketSettings; tree: string | null; region: TicketRegion };
