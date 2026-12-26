/** What tells who calls: the ticket the environment names, the run's unit of the scope the caller is in, and the ticket `--ticket=` names; null for each that there is not. */
export type Caller = Readonly<{ ticket: string | null; unit: string | null; named: string | null }>;

/** The ticket whose processes the caller may touch, and the folder of its files. */
export type Owned = Readonly<{ key: string; ticketDir: string }>;

/** The key a caller may act for, or the refusal of why there is none. */
export type KeyOrRefusal = Readonly<{ key: string }> | Readonly<{ refusal: string }>;
