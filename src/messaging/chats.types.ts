/** Where a line of output goes: a function that takes the line. */
export type LineSink = (line: string) => void;

/** The options of `main`: the home directory, and where the output and the errors go. */
export type ChatsOptions = { home?: string; env?: Readonly<Record<string, string | undefined>>; out?: LineSink; err?: LineSink; };

/** What listing the chats needs: the home directory, and where the output and the errors go. */
export type ChatsListing = { home: string; env: Readonly<Record<string, string | undefined>>; out: LineSink; err: LineSink; };

/** What one run of the chats command gave: its exit code, the lines it printed, and the errors it printed. */
export type ChatsRun = { code: number; out: string[]; err: string[]; };
