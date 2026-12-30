/** What one open pane's shell shows: the run scope it is in, or else the units its environment names. */
export type PaneShell = Readonly<{ scope: string | null; units: readonly string[] }>;
