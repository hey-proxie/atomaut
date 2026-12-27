/** What a probe writes: the lines its watcher said, and its record's figures. */
export type ProbeAnswer = Readonly<{ said: string[]; lastHour: number; longestMs: number; longestIn: string }>;

/** How a probe holds its thread: `atOnce`, as soon as its watcher is started. */
export type ProbeOptions = Readonly<{ atOnce?: boolean }>;
