/** One agent of herdr's listing: the session label it runs under, and the status herdr reports for it. */
export type ListedAgent = { label: string; status: string; };
/** The clock and listing a gone-holder reading is made from: the tick's time, the listed agents (`null` when herdr could not be read), and the first tick the holder was seen gone. */
export type GoneContext = { now: number; agents?: ListedAgent[] | null; goneSince?: number | null; };
/** The part of a listed agent that says whether herdr detected an agent in it. */
export type AgentStatusFields = { status?: string; };
