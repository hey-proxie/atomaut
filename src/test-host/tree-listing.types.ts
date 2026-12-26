/** What git did: what it printed, or what it said when it failed. */
export type GitReading = { out: string } | { failed: string };

/** Each recorded directory's readings, by the arguments joined with a space. */
export type Listings = Record<string, Record<string, GitReading>>;
