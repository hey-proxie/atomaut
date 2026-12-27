/** One pane of a listing of the org: its label and its status. */
export type AgentRow = { label: string; status: string };

/** The options of a holder's idle reading in the fixtures: its waits, its pull requests, the listing and when it went idle. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the fixture fills a left-out idleSince with 50 minutes ago, and idle-claimant.test.ts passes null for no memory yet
export type ReadingOptions = { waitKinds?: string[]; prs?: object[]; agents?: unknown; idleSince?: number | null };

/** The idle clock of a holder, in milliseconds. */
export type IdleClockReading = { idleMs: number };

/** A reading that names the wait fields it cleared. */
export type FieldsReading = { fields: string[] };

/** The options of a red pull request in the fixtures: its check rollup, and any other field merged over the pull request. */
export type RedPrOptions = { rollup?: object[] } & Record<string, unknown>;
