/** The level a journal line is judged at. */
export type Level = "info" | "warn" | "error";

/** A journal entry as the rules shape it: its unit, its event and its level. */
export type Shaped = Readonly<{ unit: string; event: string; level: Level }>;

/** What the rules judge a journal line by: its unit, message, event and priority, and whether it is systemd's own line of a unit that starts or stops. */
export type RuleLine = Readonly<{ unit: string; line: string; event: string; priority: number; isJobLine: boolean }>;

/** A line of a unit that is judged by its words, and whether systemd or its priority already calls it a failure. */
export type WordsLine = Readonly<{ unit: string; line: string; isFailure: boolean }>;

/** One event of a terminal's episode: the episode's id, and whether it says the episode recovered. */
export type TerminalEvent = Readonly<{ episode: string; recovered: boolean }>;

/** A kernel line of a kill for a cgroup's memory: the one that names the cgroup, and says whether its kill was meant, or one of a killed process. */
export type MemoryKill = Readonly<{ kind: "named"; isOnPurpose: boolean }> | Readonly<{ kind: "killed" }>;
