/** What a reading's marks carry into the memory: whether the holder was idle (#2999), the unanswered-nudge count (agent-org#743), and the tick the holder was first found idle. */
/** Writes a file's text: the path and the text to write. */
export type TextWriter = (path: string, data: string) => void;
