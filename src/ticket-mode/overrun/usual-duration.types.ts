/** A usual duration kept for a check, with when it was read. */
export type Kept = Readonly<{ usualMs: number | null; at: number; readFor: string }>;

/** The check a usual duration is asked for: its repository, name and details link. */
export type AskedCheck = Readonly<{ repository: string; name: string; detailsUrl: string }>;

/** Whether a usual duration in ms says a check is too short to be stopped. */
export type IsTooShort = (usualMs: number) => boolean;
