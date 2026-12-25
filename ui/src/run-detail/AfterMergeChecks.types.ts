import type { CheckRow } from "./after-merge-check-rows.types.ts";
/** The props of the After-merge checks: the rows of the ticket, and why they cannot be read, if they cannot. */
export type AfterMergeChecksProps = Readonly<{ rows: readonly CheckRow[]; unreadable?: string }>;
