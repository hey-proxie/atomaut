/** A gate a test's tracker waits on: its `open`, and the error it fails with when it has one. */
export type Gate = { open: () => void; error?: Error };
