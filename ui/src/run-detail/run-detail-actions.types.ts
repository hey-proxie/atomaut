/** The requests a stand-in fetch recorded for a run page, each with its method and path. */
export type RunRequestLog = { requests: readonly { method: string; path: string }[] };
