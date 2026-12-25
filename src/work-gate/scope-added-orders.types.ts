/** An open row as the scope check reads it: its number, body, labels and tracker. */
export type OpenRow = { number: number; body?: unknown; labels?: (string | { name?: string })[]; repoKey?: string };
/** The comment page of one claimed row, as the scope check reads it. */
export type RowComments = { number?: number; comments?: { body?: unknown }[] };
/** One claimed row: the scope its claim record holds (`null` for none) beside the hash of the live row. */
export type ClaimedScope = { number: number; holder: string | null; scope: string | null; live: string };
/** A claimed row whose Region or Acceptance reads differently from what was claimed. */
export type ScopeAddedReading = { kind: "scope-added-mid-row"; number: number; holder: string | null; claimed: string; live: string };
/** The options of reading the claimed rows: the open rows, their comment pages, and the holder reader. */
export type ClaimedScopesOptions = { openRows: OpenRow[] | null | undefined; claimedComments: RowComments[] | null | undefined; holderOf: (row: OpenRow) => string | null };
/** The options of the readings: the claimed rows. */
export type ScopeAddedReadingsOptions = { claimed: ClaimedScope[] };
/** The options of the orders: the most orders one tick emits. */
export type ScopeAddedOrdersOptions = { limit: number };
/** One order's parts: the reading's row, holder and hashes, and its discriminator. */
export type ScopeAddedOrderOptions = { number: number; holder: string | null; claimed: string; live: string; discriminator: string };
/** The claim record fixture: the scope it holds, or that it releases the row. */
export type RecordFixture = { scope?: string | null; released?: boolean };
/** The claimed row fixture: the live body, the comment bodies, the labels, and fields added to the row. */
export type ClaimedFixture = { body?: unknown; comments?: string[] | null; labels?: string[]; extra?: Record<string, unknown> };
/** A row's labels as the holder reader reads them. */
export type FixtureRow = { labels?: ({ name?: string } | string)[] };
/** One order the org-health tick offers, as the scope tests read it back. */
export type TickOrder = { subject: string; session: string; prompt: string };
