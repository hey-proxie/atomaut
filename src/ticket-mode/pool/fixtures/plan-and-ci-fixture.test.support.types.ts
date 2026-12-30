/** The fields a talk session's leftover workspace may override. */
export type TalkLeftoverFields = Partial<{ workspace_id: string; label: string; name: string | null; session: string | null }>;

/** A pull request's link, as a test reads it from a list. */
export type PullLink = { url: string };
