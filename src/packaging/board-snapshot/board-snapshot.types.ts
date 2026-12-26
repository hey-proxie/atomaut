/** A file a snapshot writes: its path, and the text written to it. */
export type WrittenFile = { path: string; data: string };

/** What a page of the items query carries beside `data`: top-level fields such as `errors`, and the items node itself. */
export type SeamPageOptions = { extra?: Record<string, unknown>; items?: unknown };
