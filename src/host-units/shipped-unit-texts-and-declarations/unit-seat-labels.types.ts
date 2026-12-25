/** Where a project's seat roster is: the file that holds it, or the labels it gives when there is no file to read. */
export type SeatRosterSource = { path: string } | { labels: [] | null };

/** The parsed roster file: its `live` list, when it has one. */
export type RosterDocument = { live?: unknown };

/** One entry of the roster's `live` list, as far as the seat labels read it. */
export type RosterEntry = { name?: unknown, spare?: unknown, family?: unknown };
