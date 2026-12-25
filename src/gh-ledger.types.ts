import type { parseLedger } from "./gh-ledger/parse-ledger.ts";
import type { parseRollup } from "./gh-ledger/hourly-callers.ts";

/** The options the report reads from its command line: where the ledger is, the filters, and what to print. */
export type CliOptions = { file?: string; account?: string; resource?: string; limit?: number; perHour?: boolean; byRead?: boolean; byQuery?: boolean; since?: number; until?: number; };

/** What the report reads: the ledger entries, the hourly rollup, and the filters that narrow them. */
export type Ledger = { entries: ReturnType<typeof parseLedger>, rollup: ReturnType<typeof parseRollup>, where: Pick<CliOptions, "account" | "resource" | "limit"> };

/** The options the report asks for, out of the command line options. */
export type Asked = Pick<CliOptions, "perHour" | "byRead" | "byQuery" | "since" | "until">;
