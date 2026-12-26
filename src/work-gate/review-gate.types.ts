/** One check run as the REST API gives it: its `id` (a larger one is newer), its `name`, and its `summary` (`output.summary`). */
export type CheckRun = { id?: number; name?: string; summary?: unknown; };

/** The newest run of one check name: its `id` and its `summary`. */
export type NewestCheckRun = { id: number; summary?: unknown; };
