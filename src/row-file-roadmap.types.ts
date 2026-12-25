/** What a call made while its output was captured returned, with the text it wrote to each stream. */
export type CapturedRun<T> = { value: T; stdout: string; stderr: string; };

/** The writers that take over a process's stdout and stderr while a test runs. */
export type OutputRedirect = { stdout: (chunk: string) => void; stderr: (chunk: string) => void; };

/** The function that puts the process's output back where it was. */
export type Restore = () => void;

/** The fixtures of the fake board: the Roadmap value of the epic, and whether its field is missing, unreadable, or its edit fails or is ignored. */
export type FakeBoardOptions = { epicValue?: string | null; epicUnreadable?: boolean; fieldMissing?: boolean; editFails?: boolean; editIgnored?: boolean };

/** A row of the board as the test reads it: the Roadmap value it holds. */
export type ValueRow = { value: string | null };

/** A piece of work that gives back a value when it is run. */
export type CapturedWork<T> = () => T;
