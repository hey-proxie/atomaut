/** What one read of a pane shows: `output` is a digest, `error` the provider error line, or null, and `limited` that the error is the engine's usage limit. */
export type PaneProgress = Readonly<{ output: string; error: string | null; limited?: true }>;
