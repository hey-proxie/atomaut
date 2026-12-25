/** What a reading's marks carry into the memory: whether the holder was idle (#2999), the unanswered-nudge count (agent-org#743), and the tick the holder was first found idle. */
export type MemoryMarks = { idle?: boolean; count?: number; idleSince?: number; };

/** What one reading leaves in the memory: when it was nudged, when it was first found idle or gone, and the marks above. */
export type MemoryEntry = { nudgedAt?: number; goneSince?: number; idleSince?: number; idle?: boolean; nudges?: number; };

/** The idle mark a memory keeps when the holder was idle, and nothing otherwise. */
export type IdleMark = { idle: true } | {};

/** The unanswered-nudge count a memory keeps, when it is more than one. */
export type NudgesMark = { nudges: number } | {};

/** Writes a file's text: the path and the text to write. */
export type TextWriter = (path: string, data: string) => void;
