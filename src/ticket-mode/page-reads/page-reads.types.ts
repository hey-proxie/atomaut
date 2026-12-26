/** One round of page reads, done or to be read again. */
export type Round = readonly string[];

/** The page reads the ticket mode keeps for each page. */
export type PageReads = Readonly<{ rounds: readonly Round[]; wireBytes: number; jsonBytes: number }>;

/** The time a page's draw took. */
export type DrawTime = Readonly<{ tunnel: number; roundTrips: number; tracker: number; transfer: number; total: number }>;
