/** One event of an issue's timeline, as far as closing an issue is concerned. */
export type CloseEvent = Readonly<{ event: string; commit_id: string | null; actor: { type?: string } | null }>;
