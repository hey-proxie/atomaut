/** How a time is said: `HH:MMZ`, or `MM-DD HH:MMZ` for a window over a day, so lines of two days are told apart; `no time` for a line whose log has none. */
export type TimeWords = (at: number | null) => string;

/** The window a log is read over: its start and the current time, both in milliseconds. */
export type LogWindow = Readonly<{ since: number; now: number }>;
