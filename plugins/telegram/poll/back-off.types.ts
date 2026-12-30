import type { ListenOptions } from "../../../src/messaging/providers/provider-contract.types.ts";
import type { LinePrinter } from "../index.types.ts";
import type { Hearing } from "./hearing.types.ts";

/** The options of a back-off after a failed turn: the log, the wait seam and the hearing. */
export type BackOffOptions = { log: LinePrinter; sleep: ListenOptions["sleep"]; hearing: Hearing };
