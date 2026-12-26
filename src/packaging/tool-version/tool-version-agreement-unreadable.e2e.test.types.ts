/** A last CI run's reading when its version may be none, or the reason it could not be read. */
export type VersionOrUnreadable = { version?: string | null; unreadable?: string };
