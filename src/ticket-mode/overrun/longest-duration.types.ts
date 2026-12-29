/** A longest duration kept for a check, with when it was read. */
export type Kept = Readonly<{ longestMs: number | null; at: number }>;

/** The check a longest duration is asked for: its repository, name and details link. */
export type AskedCheck = Readonly<{ repository: string; name: string; detailsUrl: string }>;

/** Whether a longest duration in ms says a check is too short to be stopped. */
export type IsTooShort = (longestMs: number) => boolean;
