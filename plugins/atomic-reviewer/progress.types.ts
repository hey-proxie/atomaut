/** What one read of a pane shows: `output` is a digest, and `error` the provider error line, or null. */
export type PaneProgress = Readonly<{ output: string; error: string | null }>;
