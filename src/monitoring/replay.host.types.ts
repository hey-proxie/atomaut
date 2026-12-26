/** One row of the dashboard's "failing now" panel: the unit, and its last line when it has one. */
export type FailingRow = { unit: string; last_line?: string };

/** The part of the hosts-and-failures dashboard the replay reads: its panels, and each panel's queries. */
export type DashboardFile = { panels: { title: string; targets?: { expr: string }[] }[] };
