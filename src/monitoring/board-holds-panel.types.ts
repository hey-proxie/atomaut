/** What the test reads of a shipped dashboard: each panel's queries. */
export type ShownPanels = { panels: readonly { targets?: readonly { expr: string; legendFormat?: string }[] }[] };
