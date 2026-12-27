/** What a probe writes: the lines its watcher said, and its record's figures. */
export type ProbeAnswer = Readonly<{ said: string[]; lastHour: number; longestMs: number; longestIn: string }>;
