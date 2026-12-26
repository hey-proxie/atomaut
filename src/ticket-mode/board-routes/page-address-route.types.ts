/** What `GET /api/page-address` answers: the page's address (null when the board cannot name it, with why), and whether it is reached over the tailnet or only on this machine's loopback. */
export type PageAddress = Readonly<{ page: string | null; reach: "tailnet" | "loopback"; why?: string }>;

/** What the route reads through: the board's own reckoning of its page's address, absent on a board that makes none. */
export type PageAddressRouteDependencies = Readonly<{ pageAddress?: () => Promise<PageAddress> }>;

/** The name and port of a page, as the exposure is asked for the origins that serve it. */
export type OriginsAsk = Readonly<{ name: string; port: number }>;
