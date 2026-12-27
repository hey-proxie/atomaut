/** An order the gate makes, as these tests read it. */
/** The options of the status summary: the Actions component's status, and fields spread over the summary last. */
export type SummaryOptions = { actions?: string; extra?: Record<string, unknown> };

/** A status page a child process serves: its address, and how to stop it. */
export type ServedPage = { url: string, stop: () => void };

/** A status-page case: the page's address, and the directory its file is kept in. */
export type StatusPageCase = { url: string; directory: string };

/** A stale-reading case: the page's address, how to stop it, and the file its earlier reading was kept in. */
export type StaleStatusCase = { url: string; stop: () => void; file: string };
