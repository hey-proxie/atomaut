/** The two reads of the route: log lines, and figures. */
export type MonitoringReadKind = "lines" | "figures";

/** What the route reads through: the board's clock, and the addresses `tickets.monitoring` names, each absent on a board told of none. */
export type MonitoringReadDependencies = Readonly<{ now: () => number; monitoringLogs?: string; monitoringMetrics?: string }>;

/** The request the route is given: its method, its path and its query. */
export type MonitoringReadRequest = Readonly<{ method: string; path: string; query: URLSearchParams }>;
