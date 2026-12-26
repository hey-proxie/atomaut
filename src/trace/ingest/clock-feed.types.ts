/**
 * `bornAt` is when the row was FILED or the pull request OPENED; `since` is when the outcome clock starts (the same instant for a pull request, the newest claim for a
 * row) and `null` when the store holds nothing that dates it (an unknown, never an age); `stoppedAt` is when a merge or a close stopped it, `null` while it runs.
 */
export type RowClock = { bornAt: number | null; since: number | null; stoppedAt: number | null };

/** The item the clock dates: its repository, its kind (`pr` or `row`) and its number. */
export type ClockSubject = { repo: string; kind: "pr" | "row"; number: number };

/** The flags a claim record is written with: `released` is true for the release a holder writes on its way out. */
export type ClaimFlags = { released?: boolean };

/** One claim record of a fixture item: when it was written, and by which session. */
export type FixtureClaim = { at: any; released: boolean; session: any };

/** One fixture item, a pull request or a row, with its creation and close times, and its claims. */
export type FixtureItem = { kind: string; number: number; createdAt: number; closedAt?: undefined; claims?: undefined; } | { kind: string; number: number; createdAt: number; closedAt: number; claims?: undefined; } | { kind: string; number: number; createdAt: number; claims: FixtureClaim[]; closedAt?: undefined; } | { kind: string; number: number; createdAt: number; claims: FixtureClaim[]; closedAt: number; };

/** A fixture item, found by its number. */
export type NumberedFixture = { number: any };

/** The "open ..." reading the clock states, as far as the test reads it. */
// eslint-disable-next-line clean-code/ts-no-null-and-undefined -- the org-health readings give firstTrippedAt as a time, as null (a reading whose trip time is unknown), or leave it out, and the test reads all three
export type StatedReading = { signal?: string; status?: "tripped" | "clear" | "unknown"; detail: any; firstTrippedAt?: number | null; discriminator?: string | undefined; prompt?: string | undefined; };
