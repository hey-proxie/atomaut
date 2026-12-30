/** One held filing as the page draws it: the title, why it is held, who found it, and the others like it. */
export type FilingRow = Readonly<{ id: string; title: string; why: string; foundBy: string; more: string }>;

/** The held filings in the two groups the page draws: those a person decides, and those that wait. */
export type FilingSections = Readonly<{ needsYou: readonly FilingRow[]; waiting: readonly FilingRow[] }>;
