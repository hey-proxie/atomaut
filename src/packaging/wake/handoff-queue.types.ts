/** One write the handoff queue asked for: the file path, the text written, and the write options. */
export type WrittenFile = { path: string; data: string; opts: unknown };
