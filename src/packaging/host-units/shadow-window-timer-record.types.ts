/** The state a window timer host is set up in: its diff record, its marker, and whether the timer is enabled. */
export type WindowHostState = { record: string | null; marker: string | null; enabled: "enabled" | "disabled" };
