/** The fields a talk session's leftover workspace may override, and which of its name and its session herdr lists without. */
export type TalkLeftoverFields = Partial<{ workspace_id: string; label: string; name: string; session: string; without: readonly ("name" | "session")[] }>;

/** A pull request's link, as a test reads it from a list. */
export type PullLink = { url: string };
