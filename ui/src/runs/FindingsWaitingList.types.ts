import type { FilingRow } from "./filings-model.types.ts";

/** The props of one held filing: the row it draws. */
export type HeldFilingRowProps = Readonly<{ row: FilingRow }>;

/** The props of a section of held filings: its heading and its rows. */
export type HeldFilingSectionProps = Readonly<{ label: string; rows: readonly FilingRow[] }>;

/** The props of the group of held filings: the rows held for an escalation item, and the rows that wait. */
export type HeldFilingGroupProps = Readonly<{ needsYou: readonly FilingRow[]; waiting: readonly FilingRow[] }>;
